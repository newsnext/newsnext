import type { RadarWindowConnection, RadarWindowContext } from "@newsnext/application/radar/window"
import type { WebAccessSettings, WebAccessUpdate, WebPortCheck } from "@newsnext/application/web-settings"
import type { ApplicationClient } from "./application-client.ts"
import type { Application } from "./application.ts"
import { Buffer } from "node:buffer"
import { randomBytes, timingSafeEqual } from "node:crypto"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { isIP } from "node:net"
import { networkInterfaces } from "node:os"
import { join, resolve, sep } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { readRssSubscription } from "@newsnext/application/radar/subscription"
import { isWebPort, WEB_SERVER_CHANGED } from "@newsnext/application/web-settings"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { errorInfo } from "./errors.ts"
import { safeFile } from "./files.ts"
import { isLocalWebRequest } from "./web-access.ts"
import { contentType, resourceCacheControl, WebResources } from "./web-resources.ts"

type Server = Bun.Server<undefined>
interface EventStream { session: Session, write: (data: Uint8Array) => void, end: () => void }
const encoder = new TextEncoder()

interface Session {
  expiresAt: number
  localOnly?: boolean
  context?: RadarWindowContext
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
export class WebServer {
  readonly application: Application
  private readonly desktopToken?: string
  private readonly onOpenRadar?: (connection: RadarWindowConnection) => Promise<void>
  private readonly client: ApplicationClient
  private frontendOrigin?: string
  private unsubscribe?: () => void
  private server?: Server
  private passwordHash = ""
  private host = "127.0.0.1"
  private configuredHost = "127.0.0.1"
  private enabled = true
  private updating: Promise<unknown> = Promise.resolve()
  private retiredServers = new Set<Server>()
  private anonymousSession: Session = { expiresAt: Number.POSITIVE_INFINITY }
  private sessions = new Map<string, Session>()
  private radarToken?: string
  private radarOpening: Promise<void> = Promise.resolve()
  private streams = new Set<EventStream>()
  private attempts = new Map<string, {
    count: number
    reset: number
  }>()

  private resources = new WebResources()

  port = 0
  url = ""
  requireToken = false
  constructor(client: ApplicationClient, desktopToken?: string, frontendOrigin?: string, onOpenRadar?: (connection: RadarWindowConnection) => Promise<void>) {
    this.client = client
    this.application = client.application
    this.desktopToken = desktopToken
    this.onOpenRadar = onOpenRadar
    this.frontendOrigin = frontendOrigin
    if (desktopToken) this.sessions.set(desktopToken, { expiresAt: Number.POSITIVE_INFINITY })
  }

  async start(): Promise<void> {
    if (this.frontendOrigin) {
      const url = new URL(this.frontendOrigin)
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.pathname !== "/" || url.search || url.hash)
        throw new Error("Frontend address must be an HTTP or HTTPS origin")
      this.frontendOrigin = url.origin
    }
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
    const port = Number(process.env.NEWSNEXT_WEB_PORT ?? config.port ?? appEnvironment(this.application.config.production).webPort)
    if (config.enabled !== undefined && typeof config.enabled !== "boolean") throw new Error("Invalid Web access setting")
    this.enabled = config.enabled ?? true
    this.configuredHost = process.env.NEWSNEXT_WEB_HOST ?? config.host ?? "127.0.0.1"
    const host = !this.enabled && !process.env.NEWSNEXT_WEB_HOST ? "127.0.0.1" : this.configuredHost
    if (config.requireToken !== undefined && typeof config.requireToken !== "boolean")
      throw new Error("Invalid Web password configuration")
    this.requireToken = config.requireToken ?? false
    try {
      this.passwordHash = (await readFile(join(this.application.config.root, "runtime/web/password-hash"), "utf8")).trim()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
    if (this.requireToken && !this.passwordHash)
      throw new Error("Web access password is not configured")
    if (!Number.isSafeInteger(port) || port < 0 || port > 65535 || (!isIP(host) && host !== "localhost"))
      throw new Error("Invalid web bind address")
    if (!this.application.config.readonly && port !== 0)
      await writeFile(configPath, `${JSON.stringify({ enabled: this.enabled, host: this.configuredHost, port, requireToken: this.requireToken })}\n`, { mode: 0o600 })
    this.server = this.createListener(port, host)
    this.port = this.server.port!
    this.host = host
    this.url = `http://127.0.0.1:${this.port}`
    this.application.webUrl = this.url
    this.application.app.webAccess = { read: () => this.settings(), update: input => this.configure(input), checkPort: port => this.checkPort(port) }
    this.application.app.openRadar = (context) => {
      // Replace sessions in the same order as native window requests.
      const task = this.radarOpening.then(async () => {
        if (!this.onOpenRadar || !this.application.app.openRadar) throw new Error("Open Radar from the NewsNext desktop app")
        const connection = this.connectRadar(context)
        try {
          await this.onOpenRadar(connection)
        } catch (error) {
          this.revokeSession(connection.token)
          throw error
        }
      })
      this.radarOpening = task.catch(() => {})
      return task
    }
    this.unsubscribe = this.client.subscribe(this.broadcast)
  }

  connectRadar(context: RadarWindowContext): RadarWindowConnection {
    if (!this.desktopToken) throw new Error("Radar requires the NewsNext desktop app")
    if (this.radarToken) this.revokeSession(this.radarToken)
    const token = randomToken()
    this.radarToken = token
    this.sessions.set(token, { expiresAt: Date.now() + 12 * 3600000, context, localOnly: true })
    return { backend: this.url, token }
  }

  private revokeSession(token: string): void {
    const session = this.sessions.get(token)
    if (!session) return
    session.expiresAt = 0
    this.sessions.delete(token)
    for (const stream of this.streams) {
      if (stream.session === session) stream.end()
    }
  }

  private createListener(port: number, hostname: string): Server {
    return Bun.serve({
      hostname,
      port,
      development: false,
      maxRequestBodySize: 2 * 1024 * 1024,
      idleTimeout: 15,
      fetch: async (req, server) => {
        const headers = new Headers({ "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" })
        try {
          await this.updating
          return await this.handle(req, server, headers)
        } catch (error) {
          return this.json(headers, 400, { error: errorInfo(error) })
        }
      },
    })
  }

  private retire(server: Server): void {
    this.retiredServers.add(server)
    void server.stop().finally(() => this.retiredServers.delete(server))
  }

  private settings(): WebAccessSettings {
    const lanAccess = !["127.0.0.1", "::1", "localhost"].includes(this.configuredHost)
    const addresses = this.enabled && lanAccess
      ? [...new Set(Object.entries(networkInterfaces()).filter(([name]) => !/^(?:utun|tun|tap|wg|tailscale|docker|veth)/i.test(name)).flatMap(([, interfaces]) => (interfaces ?? []).filter(address => address.family === "IPv4" && !address.internal).map(address => `http://${address.address}:${this.port}`)))].sort()
      : []
    return { port: this.port, portManaged: Boolean(process.env.NEWSNEXT_WEB_PORT) && Number(process.env.NEWSNEXT_WEB_PORT) !== 0, enabled: this.enabled, lanAccess, requirePassword: this.requireToken, hasPassword: Boolean(this.passwordHash), localAddress: this.url, addresses, readonly: this.application.config.readonly, hostManaged: Boolean(process.env.NEWSNEXT_WEB_HOST) }
  }

  private async checkPort(value: unknown): Promise<WebPortCheck> {
    if (!isWebPort(value))
      throw new Error("Port must be an integer between 1 and 65535")
    if (value === this.port) return { port: value, available: true }
    try {
      const probe = Bun.listen({ hostname: this.host, port: value, socket: { data() {}, open(socket) {
        socket.end()
      } } })
      probe.stop(true)
      return { port: value, available: true }
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException
      return { port: value, available: false, reason: code === "EADDRINUSE" ? "inUse" : code === "EACCES" || code === "EPERM" ? "permissionDenied" : "unavailable" }
    }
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
      try {
        this.server = this.createListener(port, host)
      } catch (error) {
        if (!portChanged) {
          this.server = this.createListener(previousPort, previousHost)
        }
        throw error
      }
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
        await this.server!.stop(true)
        if (portChanged) {
          this.server = previousServer
        } else {
          this.server = this.createListener(previousPort, previousHost)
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
    const data = encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
    for (const stream of this.streams) stream.write(data)
  }

  private events(req: Request, session: Session, headers: Headers): Response {
    if (this.streams.size >= 128) throw new Error("Too many event streams")
    let end: () => void
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        let closed = false
        let timer: ReturnType<typeof setInterval> | undefined
        const stream: EventStream = {
          session,
          write: (data) => {
            if (closed) return
            if ((controller.desiredSize ?? 0) < data.byteLength) {
              stream.end()
              return
            }
            controller.enqueue(data)
          },
          end: () => {
            if (closed) return
            closed = true
            clearInterval(timer)
            req.signal.removeEventListener("abort", stream.end)
            this.streams.delete(stream)
            if (!cancelled) controller.close()
          },
        }
        timer = setInterval(() => {
          if (session.expiresAt < Date.now()) stream.end()
          else stream.write(encoder.encode(": heartbeat\n\n"))
        }, 20000)
        end = stream.end
        this.streams.add(stream)
        req.signal.addEventListener("abort", end, { once: true })
        stream.write(encoder.encode(": connected\n\n"))
        if (req.signal.aborted) end()
      },
      cancel: () => {
        cancelled = true
        end()
      },
    }, new ByteLengthQueuingStrategy({ highWaterMark: 1024 * 1024 }))
    headers.set("Content-Type", "text/event-stream")
    headers.set("Cache-Control", "no-store")
    return new Response(body, { headers })
  }

  private prune(): void {
    for (const [token, session] of this.sessions) {
      if (session.expiresAt <= Date.now())
        this.sessions.delete(token)
    }
    for (const [key, attempt] of this.attempts) {
      if (attempt.reset <= Date.now())
        this.attempts.delete(key)
    }
  }

  private requiresPassword(req: Request, remoteAddress: string | undefined): boolean {
    return this.requireToken && !isLocalWebRequest(remoteAddress, req.headers.get("host") ?? undefined)
  }

  private session(req: Request, remoteAddress: string | undefined): Session | undefined {
    this.prune()
    const token = req.headers.get("authorization")?.replace(/^Bearer /, "") ?? ""
    const candidate = this.sessions.get(token)
    const session = candidate?.localOnly && !isLocalWebRequest(remoteAddress, req.headers.get("host") ?? undefined) ? undefined : candidate
    if (!this.enabled) return token === this.desktopToken || session?.context ? session : undefined
    return session ?? (this.requiresPassword(req, remoteAddress) ? undefined : this.anonymousSession)
  }

  private json(headers: Headers, status: number, body: unknown): Response {
    headers.set("Cache-Control", "no-store")
    return Response.json(body, { status, headers })
  }

  private async body(req: Request): Promise<Record<string, unknown>> {
    if (!req.headers.get("content-type")?.startsWith("application/json")) throw new Error("Expected JSON")
    const value: unknown = await req.json()
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected object")
    return value as Record<string, unknown>
  }

  private async handle(req: Request, server: Server, headers: Headers): Promise<Response> {
    const remoteAddress = server.requestIP(req)?.address
    const host = req.headers.get("host") ?? ""
    let origin: string
    try {
      const url = new URL(`http://${host}`)
      const hostname = url.hostname.replace(/^\[|\]$/g, "")
      if ((!isIP(hostname) && hostname !== "localhost") || Number(url.port || 80) !== this.port)
        throw new Error("Invalid Host")
      origin = url.origin
    } catch {
      return this.json(headers, 403, { error: { message: "Invalid Host header" } })
    }
    const path = new URL(req.url).pathname
    if (path.startsWith("/api/")) {
      // Local WebViews may serialize their custom scheme origin as null.
      // Only the desktop host receives this per-process session through preload.
      const desktopOrigins = ["null", "mygo://localhost", "http://mygo.localhost", ...(this.frontendOrigin ? [this.frontendOrigin] : [])]
      const desktopOrigin = Boolean(this.desktopToken && desktopOrigins.includes(req.headers.get("origin") ?? ""))
      const hostedOrigin = req.headers.get("origin") === "https://web.newsnext.app"
      if (req.headers.get("origin") && req.headers.get("origin") !== origin && !hostedOrigin && !desktopOrigin) {
        return this.json(headers, 403, { error: { message: "Origin rejected" } })
      }
      if (hostedOrigin || desktopOrigin) {
        headers.set("Access-Control-Allow-Origin", req.headers.get("origin")!)
        headers.set("Vary", "Origin")
        if (req.method === "OPTIONS") {
          const method = req.headers.get("access-control-request-method")
          const requestedHeaders = String(req.headers.get("access-control-request-headers") ?? "").toLowerCase().split(",").map(value => value.trim()).filter(Boolean)
          if (!["GET", "POST"].includes(String(method)) || requestedHeaders.some(value => !["authorization", "content-type", "x-newsnext-client"].includes(value))) {
            return this.json(headers, 403, { error: { message: "Preflight rejected" } })
          }
          headers.set("Access-Control-Allow-Methods", "GET, POST")
          headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-NewsNext-Client")
          headers.set("Access-Control-Max-Age", "600")
          return new Response(null, { status: 204, headers })
        }
      }
      const session = this.session(req, remoteAddress)
      if (desktopOrigin && !session?.context && !equal(req.headers.get("authorization") ?? "", `Bearer ${this.desktopToken}`)) {
        return this.json(headers, 403, { error: { message: "Desktop session required" } })
      }
      if (session?.context && !desktopOrigin)
        return this.json(headers, 403, { error: { message: "Radar requires a desktop origin" } })
      if (req.method === "POST" && req.headers.get("x-newsnext-client") !== "web") {
        return this.json(headers, 403, { error: { message: "Missing client header" } })
      }
      if (path === "/api/radar") {
        if (!desktopOrigin || !equal(req.headers.get("authorization") ?? "", `Bearer ${this.desktopToken}`))
          return this.json(headers, 403, { error: { message: "Desktop session required" } })
        if (req.method !== "POST") return new Response(null, { status: 405, headers })
        const input = await this.body(req)
        if (typeof input.href !== "string" || input.href.length > 32768)
          throw new Error("Invalid RSS subscription route")
        const subscription = readRssSubscription(input.href)
        if (!subscription)
          throw new Error("Invalid RSS subscription route")
        const openRadar = this.application.app.openRadar
        if (!openRadar) throw new Error("Radar window is unavailable")
        await openRadar({ subscription })
        return this.json(headers, 200, { result: null })
      }
      if (!this.enabled && (path === "/api/auth" || path === "/api/login")) {
        return this.json(headers, 403, { error: { message: "Web access is disabled. Enable it in the NewsNext desktop app" } })
      }
      if (path === "/api/auth") {
        if (req.method !== "GET") {
          return new Response(null, { status: 405, headers })
        }
        return this.json(headers, 200, { requireToken: this.requiresPassword(req, remoteAddress) })
      }
      if (path === "/api/login") {
        if (session?.context)
          return this.json(headers, 403, { error: { message: "Web login is unavailable in Radar" } })
        if (req.method !== "POST") {
          return new Response(null, { status: 405, headers })
        }
        const input = await this.body(req)
        if (this.requiresPassword(req, remoteAddress)) {
          const key = remoteAddress ?? "unknown"
          const attempt = this.attempts.get(key) ?? { count: 0, reset: Date.now() + 60000 }
          if (attempt.reset < Date.now()) {
            attempt.count = 0
            attempt.reset = Date.now() + 60000
          }
          this.attempts.set(key, attempt)
          if (++attempt.count > 10) {
            return this.json(headers, 429, { error: { message: "Try again in one minute" } })
          }
          if (typeof input.token !== "string" || input.token.length > 256 || !await Bun.password.verify(input.token, this.passwordHash)) {
            return this.json(headers, 401, { error: { message: "Incorrect password" } })
          }
        }
        this.prune()
        if (this.sessions.size >= 1024)
          throw new Error("Too many sessions")
        const token = randomToken()
        this.sessions.set(token, { expiresAt: Date.now() + 12 * 3600000, localOnly: isLocalWebRequest(remoteAddress, req.headers.get("host") ?? undefined) })
        return this.json(headers, 200, { token })
      }
      if (!session) {
        return this.json(headers, 401, { error: { message: "Sign in to NewsNext" } })
      }
      if (path === "/api/events" && req.method === "GET") {
        server.timeout(req, 0)
        return this.events(req, session, headers)
      }
      if (req.method !== "POST") return new Response(null, { status: 405, headers })
      if (path === "/api/image") {
        const input = await this.body(req)
        if (typeof input.url !== "string" || input.url.length > 16384)
          throw new Error("Invalid image URL")
        server.timeout(req, 0)
        const image = await this.application.app.image(input.url, AbortSignal.any([req.signal, AbortSignal.timeout(30000)]))
        headers.set("Content-Type", image.type)
        headers.set("Cache-Control", "no-store")
        headers.set("Content-Security-Policy", "sandbox; default-src 'none'")
        return new Response(new Uint8Array(image.body), { headers })
      }
      if (path === "/api/rpc" || path === "/api/insight") {
        const input = await this.body(req)
        const request = path === "/api/rpc"
          ? { type: "call" as const, method: input.method as string, params: input.params }
          : { type: "insight" as const, input }
        server.timeout(req, 0)
        const result = await this.client.request(request, { origin, signal: req.signal, radar: session.context })
        return this.json(headers, 200, { result })
      }
      return new Response(null, { status: 404, headers })
    }
    if (!["GET", "HEAD"].includes(req.method ?? "")) {
      return new Response(null, { status: 405, headers })
    }
    if (path.startsWith("/insights/")) {
      return this.serveInsightResource(path, req, headers, origin)
    }
    const webRoot = this.webRoot()
    const relative = decodeURIComponent(path)
    const isAppRoute = relative === "/" || /^\/board\/[^/]+\/?$/.test(relative)
    if (!this.enabled && (isAppRoute || relative === "/index.html")) {
      headers.set("Content-Type", "text/plain; charset=utf-8")
      headers.set("Cache-Control", "no-store")
      return new Response("Web access is disabled. Enable it in the NewsNext desktop app.", { status: 403, headers })
    }
    if (this.frontendOrigin && (isAppRoute || relative === "/index.html")) {
      const target = new URL(this.frontendOrigin)
      const requested = new URL(req.url)
      if (isLocalWebRequest("127.0.0.1", target.host) && !isLocalWebRequest("127.0.0.1", requested.host))
        target.hostname = requested.hostname
      target.pathname = path
      target.search = requested.search
      headers.set("Location", target.href)
      headers.set("Cache-Control", "no-store")
      return new Response(null, { status: 307, headers })
    }
    if (this.frontendOrigin) return new Response(null, { status: 404, headers })
    const target = resolve(webRoot, isAppRoute ? "./index.html" : `.${relative}`)
    if (!target.startsWith(resolve(webRoot) + sep)) {
      return new Response(null, { status: 404, headers })
    }
    headers.set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src * data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'")
    headers.set("Content-Type", contentType(target))
    headers.set("Cache-Control", resourceCacheControl(isAppRoute ? "/index.html" : relative))
    try {
      return await this.resources.serve(req, target, headers, { precompressed: true })
    } catch (error) {
      if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return this.json(headers, 404, { error: { message: "Web UI is not built; run bun run build:web" } })
      this.application.logs.write("error", "newsnext::web", `Web resource ${path}: ${errorInfo(error).message}`)
      return this.json(headers, 500, { error: { message: "Could not load Web resource" } })
    }
  }

  private webRoot(directory: "dist" | "public" = "dist"): string {
    return process.env.NEWSNEXT_WEB_DIST ?? fileURLToPath(new URL(import.meta.url.endsWith(".ts") ? `../../web/${directory}/` : "./web/", import.meta.url))
  }

  private async serveInsightResource(path: string, req: Request, headers: Headers, origin: string): Promise<Response> {
    try {
      const resource = path.slice("/insights/".length)
      const shared = /^newsnext\.(?:css|js)$/.test(resource)
      let file: string
      if (shared) {
        file = await safeFile(this.webRoot("public"), `insights/${resource}`)
      } else {
        const match = /^([\w-]+)\/(.+)$/.exec(resource)
        if (!match) return new Response(null, { status: 404, headers })
        file = await this.application.insights.viewFile(match[1]!, decodeURIComponent(match[2]!))
      }
      const type = contentType(file)
      headers.set("Access-Control-Allow-Origin", "*")
      headers.set("Cache-Control", shared ? "public, no-cache" : "no-store")
      // WebKit does not match 'self' to HTTP assets in an opaque sandbox origin.
      // Name the validated resource origin explicitly without granting API access.
      const resources = `${origin}/insights/`
      headers.set("Content-Security-Policy", `sandbox allow-scripts; default-src 'self' ${resources} data: blob:; script-src 'self' ${resources} 'unsafe-inline'; style-src 'self' ${resources} 'unsafe-inline'; connect-src 'none'`)
      headers.set("Content-Type", `${type}${type.startsWith("text/") || type === "application/json" ? "; charset=utf-8" : ""}`)
      return await this.resources.serve(req, file, headers, { precompressed: shared, rewriteHtml: type === "text/html", maxSize: 16 * 1024 * 1024 })
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (error instanceof URIError || ["ENOENT", "ENOTDIR", "EINVAL"].includes(code ?? "")) return new Response(null, { status: 404, headers })
      const status = code === "EFBIG" ? 413 : 500
      this.application.logs.write(status === 500 ? "error" : "warn", "newsnext::web", `Insight resource ${path}: ${errorInfo(error).message}`)
      return this.json(headers, status, { error: { message: status === 413 ? "Insight resource exceeds the size limit" : "Could not load Insight resource" } })
    }
  }

  async close(): Promise<void> {
    await this.updating
    this.application.app.webAccess = undefined
    this.application.app.openRadar = undefined
    this.application.webUrl = ""
    this.unsubscribe?.()
    this.unsubscribe = undefined
    for (const stream of this.streams)
      stream.end()
    this.streams.clear()
    this.sessions.clear()
    this.resources.clear()
    await Promise.all([...this.retiredServers, ...(this.server ? [this.server] : [])].map(server => server.stop(true)))
    this.retiredServers.clear()
    this.server = undefined
  }
}
