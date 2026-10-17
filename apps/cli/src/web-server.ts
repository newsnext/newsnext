import type { WebAccessSettings, WebAccessUpdate, WebPortCheck } from "@newsnext/application/web-settings"
import type { IncomingMessage, Server, ServerResponse } from "node:http"
import type { ApplicationClient } from "./application-client.ts"
import type { Application } from "./application.ts"
import { Buffer } from "node:buffer"
import { randomBytes, timingSafeEqual } from "node:crypto"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { createServer as createTcpServer, isIP } from "node:net"
import { networkInterfaces } from "node:os"
import { extname, join, resolve, sep } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { isWebPort, WEB_SERVER_CHANGED } from "@newsnext/application/web-settings"
import { errorInfo } from "./errors.ts"
import { readBounded, safeFile } from "./files.ts"
import { isLocalWebRequest } from "./web-access.ts"

interface EmbedContext {
  workerId: string
  tabId: number
  url: string
  title?: string
}
interface Session {
  expiresAt: number
  localOnly?: boolean
  context?: EmbedContext
}
const randomToken = (): string => randomBytes(32).toString("base64url")
async function writePrivateFile(path: string, value: string): Promise<void> {
  await writeFile(`${path}.tmp`, `${value}\n`, { mode: 0o600 })
  await rename(`${path}.tmp`, path)
}
const equal = (left: string, right: string): boolean => {
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  return a.length === b.length && timingSafeEqual(a, b)
}
const contentTypes: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2" }
export class WebServer {
  readonly application: Application
  private readonly desktopToken?: string
  private readonly client: ApplicationClient
  private unsubscribe?: () => void
  private server?: Server
  private secret = ""
  private passwordHash = ""
  private host = "127.0.0.1"
  private configuredHost = "127.0.0.1"
  private enabled = true
  private updating: Promise<unknown> = Promise.resolve()
  private retiredServers = new Set<Server>()
  private anonymousSession: Session = { expiresAt: Number.POSITIVE_INFINITY }
  private sessions = new Map<string, Session>()
  private tickets = new Map<string, Session>()
  private streams = new Set<ServerResponse>()
  private attempts = new Map<string, {
    count: number
    reset: number
  }>()

  port = 0
  url = ""
  requireToken = false
  constructor(client: ApplicationClient, desktopToken?: string) {
    this.client = client
    this.application = client.application
    this.desktopToken = desktopToken
    if (desktopToken) this.sessions.set(desktopToken, { expiresAt: Number.POSITIVE_INFINITY })
  }

  async start(): Promise<void> {
    const configPath = join(this.application.config.root, "web-server.json")
    let config: {
      enabled?: boolean
      host?: string
      port?: number
      requireToken?: boolean
    } = {}
    try {
      config = JSON.parse(await readFile(configPath, "utf8")) as typeof config
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT")
        throw error
    }
    const port = Number(process.env.NEWSNEXT_WEB_PORT ?? config.port ?? (this.application.config.production ? 7331 : 7332))
    if (config.enabled !== undefined && typeof config.enabled !== "boolean") throw new Error("Invalid Web access setting")
    this.enabled = config.enabled ?? true
    this.configuredHost = process.env.NEWSNEXT_WEB_HOST ?? config.host ?? "127.0.0.1"
    const host = !this.enabled && !process.env.NEWSNEXT_WEB_HOST ? "127.0.0.1" : this.configuredHost
    if (config.requireToken !== undefined && typeof config.requireToken !== "boolean")
      throw new Error("Invalid web token configuration")
    this.requireToken = config.requireToken ?? false
    try {
      this.passwordHash = (await readFile(join(this.application.config.root, "runtime/web/password-hash"), "utf8")).trim()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
    try {
      this.secret = (await readFile(join(this.application.config.root, "web-access-token"), "utf8")).trim()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
    if (this.requireToken && !this.passwordHash) {
      if (this.secret && this.secret.length < 32) throw new Error("Invalid web access token")
      if (!this.secret) {
        this.secret = randomToken()
        await writeFile(join(this.application.config.root, "web-access-token"), `${this.secret}\n`, { mode: 0o600, flag: "wx" })
      }
    }
    if (!Number.isSafeInteger(port) || port < 0 || port > 65535 || (!isIP(host) && host !== "localhost"))
      throw new Error("Invalid web bind address")
    if (!this.application.config.readonly && port !== 0)
      await writeFile(configPath, `${JSON.stringify({ enabled: this.enabled, host: this.configuredHost, port, requireToken: this.requireToken })}\n`, { mode: 0o600 })
    this.server = this.createListener()
    await this.listen(this.server, port, host)
    const address = this.server.address()
    if (!address || typeof address === "string") throw new Error("HTTP listener failed")
    this.port = address.port
    this.host = host
    this.url = `http://127.0.0.1:${this.port}`
    this.application.webUrl = this.url
    this.application.app.webAccess = { read: () => this.settings(), update: input => this.configure(input), checkPort: port => this.checkPort(port) }
    this.application.app.issueEmbed = (context) => {
      this.prune()
      if (this.tickets.size >= 256)
        throw new Error("Too many open extension popups")
      const token = randomToken()
      this.tickets.set(token, { expiresAt: Date.now() + 30000, context })
      return { url: `${this.url}/radar.html#ticket=${token}` }
    }
    this.unsubscribe = this.client.subscribe(this.broadcast)
  }

  private createListener(): Server {
    const server = createServer({ maxHeaderSize: 16 * 1024, requestTimeout: 15000, headersTimeout: 10000 }, (req, res) => {
      const socket = req.socket
      res.once("finish", () => {
        if (this.retiredServers.has(server)) socket.end()
      })
      void this.updating.then(() => this.handle(req, res)).catch((error) => {
        if (!res.headersSent) this.json(res, 400, { error: errorInfo(error) })
        else res.end()
      })
    })
    return server
  }

  private retire(server: Server): void {
    this.retiredServers.add(server)
    server.close(() => this.retiredServers.delete(server))
    server.closeIdleConnections()
  }

  private listen(server: Server, port: number, host: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const failed = (error: Error) => reject(error)
      server.once("error", failed)
      server.listen(port, host, () => {
        server.off("error", failed)
        resolve()
      })
    })
  }

  private settings(): WebAccessSettings {
    const lanAccess = !["127.0.0.1", "::1", "localhost"].includes(this.configuredHost)
    const addresses = this.enabled && lanAccess
      ? [...new Set(Object.entries(networkInterfaces()).filter(([name]) => !/^(?:utun|tun|tap|wg|tailscale|docker|veth)/i.test(name)).flatMap(([, interfaces]) => (interfaces ?? []).filter(address => address.family === "IPv4" && !address.internal).map(address => `http://${address.address}:${this.port}`)))].sort()
      : []
    return { port: this.port, portManaged: Boolean(process.env.NEWSNEXT_WEB_PORT) && Number(process.env.NEWSNEXT_WEB_PORT) !== 0, enabled: this.enabled, lanAccess, requirePassword: this.requireToken, hasPassword: Boolean(this.passwordHash || this.secret), localAddress: this.url, addresses, readonly: this.application.config.readonly, hostManaged: Boolean(process.env.NEWSNEXT_WEB_HOST) }
  }

  private async checkPort(value: unknown): Promise<WebPortCheck> {
    if (!isWebPort(value))
      throw new Error("Port must be an integer between 1 and 65535")
    if (value === this.port) return { port: value, available: true }
    const probe = createTcpServer(socket => socket.destroy())
    return new Promise((resolve) => {
      probe.once("error", (error: NodeJS.ErrnoException) => {
        resolve({ port: value, available: false, reason: error.code === "EADDRINUSE" ? "inUse" : error.code === "EACCES" || error.code === "EPERM" ? "permissionDenied" : "unavailable" })
      })
      probe.listen({ port: value, host: this.host, exclusive: true }, () => {
        probe.close(() => resolve({ port: value, available: true }))
      })
    })
  }

  private configure(input: WebAccessUpdate): Promise<WebAccessSettings> {
    const task = this.updating.then(() => this.updateSettings(input))
    this.updating = task.catch(() => {})
    return task
  }

  private async updateSettings(input: WebAccessUpdate): Promise<WebAccessSettings> {
    if (this.application.config.readonly) throw new Error("Workspace is read-only")
    if ((input.enabled !== undefined && typeof input.enabled !== "boolean") || typeof input.lanAccess !== "boolean" || typeof input.requirePassword !== "boolean"
      || (input.password !== undefined && (typeof input.password !== "string" || input.password.length < 8 || input.password.length > 256))) {
      throw new Error("Invalid Web access settings; passwords must contain 8–256 characters")
    }
    if (input.port !== undefined && !isWebPort(input.port))
      throw new Error("Port must be an integer between 1 and 65535")
    const current = this.settings()
    const port = input.port ?? this.port
    if (current.portManaged && port !== this.port) throw new Error("The port is managed by NEWSNEXT_WEB_PORT")
    if (current.hostManaged && input.lanAccess !== current.lanAccess) throw new Error("The listening address is managed by NEWSNEXT_WEB_HOST")
    if (input.requirePassword && !input.password && !current.hasPassword) throw new Error("Set a password before enabling password protection")
    const hash = input.password ? await Bun.password.hash(input.password, { algorithm: "argon2id" }) : this.passwordHash
    const enabled = input.enabled ?? this.enabled
    const configuredHost = input.lanAccess === current.lanAccess ? this.configuredHost : input.lanAccess ? "0.0.0.0" : "127.0.0.1"
    const host = !enabled && !current.hostManaged ? "127.0.0.1" : configuredHost
    const previousHost = this.host
    const previousPort = this.port
    const previousServer = this.server!
    const listenerChanged = host !== previousHost || port !== previousPort
    const portChanged = port !== previousPort
    if (listenerChanged) {
      // A different port can be bound before retiring the old listener.
      if (!portChanged) this.retire(previousServer)
      const next = this.createListener()
      try {
        await this.listen(next, port, host)
      } catch (error) {
        if (!portChanged) {
          const restored = this.createListener()
          await this.listen(restored, previousPort, previousHost)
          this.server = restored
        }
        throw error
      }
      this.server = next
    }
    try {
      if (input.password) {
        const path = join(this.application.config.root, "runtime/web/password-hash")
        await mkdir(join(this.application.config.root, "runtime/web"), { recursive: true })
        await writePrivateFile(path, hash)
      }
      const path = join(this.application.config.root, "web-server.json")
      const previous = JSON.parse(await readFile(path, "utf8").catch((error) => {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
        return "{}"
      })) as Record<string, unknown>
      await writePrivateFile(path, JSON.stringify({ ...previous, enabled, host: configuredHost, port: input.port ?? previous.port ?? this.port, requireToken: input.requirePassword }))
    } catch (error) {
      if (listenerChanged) {
        this.server!.closeAllConnections()
        this.server!.close()
        if (portChanged) {
          this.server = previousServer
        } else {
          this.server = this.createListener()
          await this.listen(this.server, previousPort, previousHost)
        }
      }
      if (input.password) {
        const path = join(this.application.config.root, "runtime/web/password-hash")
        if (this.passwordHash) {
          await writePrivateFile(path, this.passwordHash)
        } else {
          await rm(path, { force: true })
        }
      }
      throw error
    }
    if (portChanged) this.retire(previousServer)
    const authenticationChanged = enabled !== this.enabled || Boolean(input.password) || input.requirePassword !== this.requireToken
    this.port = port
    this.url = `http://127.0.0.1:${port}`
    this.application.webUrl = this.url
    this.host = host
    this.configuredHost = configuredHost
    this.enabled = enabled
    this.requireToken = input.requirePassword
    this.passwordHash = hash
    if (authenticationChanged) {
      for (const [token, session] of this.sessions) {
        if (token !== this.desktopToken && !session.context) {
          session.expiresAt = 0
          this.sessions.delete(token)
        }
      }
      this.anonymousSession.expiresAt = 0
      this.anonymousSession = { expiresAt: Number.POSITIVE_INFINITY }
    }
    if (portChanged) this.application.app.emit("event", { name: WEB_SERVER_CHANGED, payload: { port } })
    if (authenticationChanged || listenerChanged) {
      for (const stream of this.streams) stream.end()
      this.streams.clear()
    }
    this.application.app.emit("event", { name: "daemon.statusChanged", payload: {} })
    return this.settings()
  }

  private broadcast = (event: unknown): void => {
    const data = `data: ${JSON.stringify(event)}\n\n`
    for (const stream of this.streams) {
      if (stream.writableLength > 1024 * 1024) {
        stream.destroy()
        continue
      }
      stream.write(data)
    }
  }

  private prune(): void {
    for (const entries of [this.sessions, this.tickets]) {
      for (const [token, session] of entries) {
        if (session.expiresAt <= Date.now())
          entries.delete(token)
      }
    }
    for (const [key, attempt] of this.attempts) {
      if (attempt.reset <= Date.now())
        this.attempts.delete(key)
    }
  }

  private requiresPassword(req: IncomingMessage): boolean {
    return this.requireToken && !isLocalWebRequest(req.socket.remoteAddress, req.headers.host)
  }

  private session(req: IncomingMessage): Session | undefined {
    this.prune()
    const token = req.headers.authorization?.replace(/^Bearer /, "") ?? ""
    const candidate = this.sessions.get(token)
    const session = candidate?.localOnly && !isLocalWebRequest(req.socket.remoteAddress, req.headers.host) ? undefined : candidate
    if (!this.enabled) return token === this.desktopToken || session?.context ? session : undefined
    return session ?? (this.requiresPassword(req) ? undefined : this.anonymousSession)
  }

  private json(res: ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" })
    res.end(JSON.stringify(body))
  }

  private async body(req: IncomingMessage): Promise<Record<string, unknown>> {
    if (!req.headers["content-type"]?.startsWith("application/json"))
      throw new Error("Expected JSON")
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > 2 * 1024 * 1024)
        throw new Error("Request exceeds 2 MiB")
      chunks.push(Buffer.from(chunk))
    }
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"))
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error("Expected object")
    return value as Record<string, unknown>
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const host = req.headers.host ?? ""
    let origin: string
    try {
      const url = new URL(`http://${host}`)
      const hostname = url.hostname.replace(/^\[|\]$/g, "")
      if ((!isIP(hostname) && hostname !== "localhost") || Number(url.port || 80) !== this.port)
        throw new Error("Invalid Host")
      origin = url.origin
    } catch {
      this.json(res, 403, { error: { message: "Invalid Host header" } })
      return
    }
    const path = new URL(req.url ?? "/", origin).pathname
    res.setHeader("X-Content-Type-Options", "nosniff")
    res.setHeader("Referrer-Policy", "no-referrer")
    if (path.startsWith("/api/")) {
      // Local WebViews may serialize their custom scheme origin as null.
      // Only the desktop host receives this per-process session through preload.
      const desktopOrigin = Boolean(this.desktopToken && ["null", "views://web"].includes(req.headers.origin ?? ""))
      const hostedOrigin = req.headers.origin === "https://web.newsnext.app"
      if (req.headers.origin && req.headers.origin !== origin && !hostedOrigin && !desktopOrigin) {
        this.json(res, 403, { error: { message: "Origin rejected" } })
        return
      }
      if (hostedOrigin || desktopOrigin) {
        res.setHeader("Access-Control-Allow-Origin", req.headers.origin!)
        res.setHeader("Vary", "Origin")
        if (req.method === "OPTIONS") {
          const method = req.headers["access-control-request-method"]
          const headers = String(req.headers["access-control-request-headers"] ?? "").toLowerCase().split(",").map(value => value.trim()).filter(Boolean)
          if (!["GET", "POST"].includes(String(method)) || headers.some(value => !["authorization", "content-type", "x-newsnext-client"].includes(value))) {
            this.json(res, 403, { error: { message: "Preflight rejected" } })
            return
          }
          res.setHeader("Access-Control-Allow-Methods", "GET, POST")
          res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-NewsNext-Client")
          res.setHeader("Access-Control-Max-Age", "600")
          res.writeHead(204).end()
          return
        }
      }
      if (desktopOrigin && !equal(req.headers.authorization ?? "", `Bearer ${this.desktopToken}`)) {
        this.json(res, 403, { error: { message: "Desktop session required" } })
        return
      }
      if (req.method === "POST" && req.headers["x-newsnext-client"] !== "web") {
        this.json(res, 403, { error: { message: "Missing client header" } })
        return
      }
      if (!this.enabled && (path === "/api/auth" || path === "/api/login")) {
        this.json(res, 403, { error: { message: "Web access is disabled. Enable it in the NewsNext desktop app" } })
        return
      }
      if (path === "/api/auth") {
        if (req.method !== "GET") {
          res.writeHead(405).end()
          return
        }
        this.json(res, 200, { requireToken: this.requiresPassword(req) })
        return
      }
      if (path === "/api/login" || path === "/api/embed") {
        if (req.method !== "POST") {
          res.writeHead(405).end()
          return
        }
        const input = await this.body(req)
        let context: EmbedContext | undefined
        if (path === "/api/login" && this.requiresPassword(req)) {
          const key = req.socket.remoteAddress ?? "unknown"
          const attempt = this.attempts.get(key) ?? { count: 0, reset: Date.now() + 60000 }
          if (attempt.reset < Date.now()) {
            attempt.count = 0
            attempt.reset = Date.now() + 60000
          }
          this.attempts.set(key, attempt)
          if (++attempt.count > 10) {
            this.json(res, 429, { error: { message: "Try again in one minute" } })
            return
          }
          if (typeof input.token !== "string" || input.token.length > 256 || !(this.passwordHash ? await Bun.password.verify(input.token, this.passwordHash) : equal(input.token, this.secret))) {
            this.json(res, 401, { error: { message: "Incorrect password or access token" } })
            return
          }
        } else if (path === "/api/embed") {
          const token = String(input.ticket ?? "")
          const ticket = this.tickets.get(token)
          this.tickets.delete(token)
          if (!ticket || ticket.expiresAt < Date.now()) {
            this.json(res, 401, { error: { message: "Popup expired; reopen the extension" } })
            return
          }
          context = ticket.context
        }
        this.prune()
        if (this.sessions.size >= 1024)
          throw new Error("Too many sessions")
        const token = randomToken()
        this.sessions.set(token, { expiresAt: Date.now() + 12 * 3600000, context, localOnly: path === "/api/login" && isLocalWebRequest(req.socket.remoteAddress, req.headers.host) })
        this.json(res, 200, { token })
        return
      }
      const session = this.session(req)
      if (!session) {
        this.json(res, 401, { error: { message: "Sign in to NewsNext" } })
        return
      }
      if (path === "/api/events" && req.method === "GET") {
        if (this.streams.size >= 128)
          throw new Error("Too many event streams")
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", "Connection": "keep-alive" })
        res.write(": connected\n\n")
        this.streams.add(res)
        const timer = setInterval(() => {
          if (session.expiresAt < Date.now())
            res.end()
          else
            res.write(": heartbeat\n\n")
        }, 20000)
        res.once("close", () => {
          clearInterval(timer)
          this.streams.delete(res)
        })
        return
      }
      if (req.method !== "POST") {
        res.writeHead(405).end()
        return
      }
      const controller = new AbortController()
      res.once("close", () => controller.abort())
      if (path === "/api/image") {
        const input = await this.body(req)
        if (typeof input.url !== "string" || input.url.length > 16384)
          throw new Error("Invalid image URL")
        const image = await this.application.app.image(input.url, AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]))
        res.writeHead(200, { "Content-Type": image.type, "Content-Length": image.body.length, "Cache-Control": "no-store", "Content-Security-Policy": "sandbox; default-src 'none'" })
        res.end(image.body)
        return
      }
      if (path === "/api/rpc" || path === "/api/insight") {
        const input = await this.body(req)
        const request = path === "/api/rpc"
          ? { type: "call" as const, method: input.method as string, params: input.params }
          : { type: "insight" as const, input }
        const result = await this.client.request(request, { origin, signal: controller.signal, popup: session.context })
        this.json(res, 200, { result })
        return
      }
      res.writeHead(404).end()
      return
    }
    if (!["GET", "HEAD"].includes(req.method ?? "")) {
      res.writeHead(405).end()
      return
    }
    if (path.startsWith("/insights/")) {
      await this.serveInsightResource(path, req, res, origin)
      return
    }
    const webRoot = this.webRoot()
    const relative = decodeURIComponent(path)
    const isAppRoute = relative === "/" || /^\/board\/[^/]+\/?$/.test(relative)
    if (!this.enabled && (isAppRoute || relative === "/index.html")) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }).end("Web access is disabled. Enable it in the NewsNext desktop app.")
      return
    }
    const target = resolve(webRoot, isAppRoute ? "./index.html" : `.${relative}`)
    if (!target.startsWith(resolve(webRoot) + sep)) {
      res.writeHead(404).end()
      return
    }
    try {
      const body = await readFile(target)
      const type = contentTypes[extname(target)] ?? "application/octet-stream"
      res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src * data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; frame-ancestors 'self' chrome-extension: moz-extension:")
      res.writeHead(200, { "Content-Type": type, "Cache-Control": extname(target) === ".html" ? "no-store" : "public, max-age=3600" })
      res.end(req.method === "HEAD" ? undefined : body)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT")
        throw error
      this.json(res, 404, { error: { message: "Web UI is not built; run bun run build:web" } })
    }
  }

  private webRoot(directory: "dist" | "public" = "dist"): string {
    return process.env.NEWSNEXT_WEB_DIST ?? fileURLToPath(new URL(import.meta.url.endsWith(".ts") ? `../../web/${directory}/` : "./web/", import.meta.url))
  }

  private async serveInsightResource(path: string, req: IncomingMessage, res: ServerResponse, origin: string): Promise<void> {
    try {
      const resource = path.slice("/insights/".length)
      let file: string
      if (/^newsnext\.(?:css|js)$/.test(resource)) {
        file = await safeFile(this.webRoot("public"), `insights/${resource}`)
      } else {
        const match = /^([\w-]+)\/(.+)$/.exec(resource)
        if (!match) throw new Error("Invalid Insight resource")
        file = await this.application.insights.viewFile(match[1]!, decodeURIComponent(match[2]!))
      }
      let body = await readBounded(file)
      const type = contentTypes[extname(file)] ?? "application/octet-stream"
      if (type === "text/html") {
        let html = body.toString("utf8")
        if (!/href=["'](?:\/insights\/|\.\.\/)newsnext\.css["']/.test(html)) html = html.replace(/(<head\b[^>]*>)/i, "$1<link rel=\"stylesheet\" href=\"/insights/newsnext.css\">")
        body = Buffer.from(html)
      }
      res.setHeader("Access-Control-Allow-Origin", "*")
      res.setHeader("Cache-Control", "no-store")
      // WebKit does not match 'self' to HTTP assets in an opaque sandbox origin.
      // Name the validated resource origin explicitly without granting API access.
      const resources = `${origin}/insights/`
      res.setHeader("Content-Security-Policy", `sandbox allow-scripts; default-src 'self' ${resources} data: blob:; script-src 'self' ${resources} 'unsafe-inline'; style-src 'self' ${resources} 'unsafe-inline'; connect-src 'none'`)
      res.writeHead(200, { "Content-Type": `${type}${type.startsWith("text/") || type === "application/json" ? "; charset=utf-8" : ""}`, "Content-Length": body.length })
      res.end(req.method === "HEAD" ? undefined : body)
    } catch {
      res.writeHead(404).end()
    }
  }

  async close(): Promise<void> {
    await this.updating
    this.application.app.webAccess = undefined
    this.application.webUrl = ""
    this.unsubscribe?.()
    this.unsubscribe = undefined
    for (const stream of this.streams)
      stream.end()
    this.streams.clear()
    this.sessions.clear()
    this.tickets.clear()
    for (const server of this.retiredServers) server.closeAllConnections()
    this.retiredServers.clear()
    if (this.server?.listening) {
      this.server.closeAllConnections()
      await new Promise<void>(done => this.server!.close(() => done()))
    }
  }
}
