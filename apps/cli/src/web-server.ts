import type { IncomingMessage, Server, ServerResponse } from "node:http"
import type { Application } from "./application.ts"
import { Buffer } from "node:buffer"
import { randomBytes, timingSafeEqual } from "node:crypto"
import { readFile, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { isIP } from "node:net"
import { extname, join, resolve, sep } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { actionContracts } from "@newsnext/sdk/actions"
import { errorInfo } from "./errors.ts"
import { readBounded, safeFile } from "./files.ts"
import { sdkStream } from "./sdk.ts"

interface EmbedContext {
  workerId: string
  tabId: number
  url: string
  title?: string
}
interface Session {
  expiresAt: number
  context?: EmbedContext
}
const randomToken = (): string => randomBytes(32).toString("base64url")
const equal = (left: string, right: string): boolean => {
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  return a.length === b.length && timingSafeEqual(a, b)
}
const contentTypes: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2" }
export class WebServer {
  readonly application: Application
  private server?: Server
  private secret = ""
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
  constructor(application: Application) {
    this.application = application
  }

  async start(): Promise<void> {
    const configPath = join(this.application.config.root, "web-server.json")
    let config: {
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
    const host = process.env.NEWSNEXT_WEB_HOST ?? config.host ?? "127.0.0.1"
    if (config.requireToken !== undefined && typeof config.requireToken !== "boolean")
      throw new Error("Invalid web token configuration")
    this.requireToken = config.requireToken ?? false
    if (this.requireToken) {
      const secretPath = join(this.application.config.root, "web-access-token")
      try {
        this.secret = (await readFile(secretPath, "utf8")).trim()
        if (this.secret.length < 32)
          throw new Error("Invalid web access token")
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT")
          throw error
        this.secret = randomToken()
        await writeFile(secretPath, `${this.secret}\n`, { mode: 0o600, flag: "wx" })
      }
    }
    if (!Number.isSafeInteger(port) || port < 0 || port > 65535 || (!isIP(host) && host !== "localhost"))
      throw new Error("Invalid web bind address")
    if (!this.application.config.readonly && port !== 0)
      await writeFile(configPath, `${JSON.stringify({ host, port, requireToken: this.requireToken })}\n`, { mode: 0o600 })
    this.server = createServer({ maxHeaderSize: 16 * 1024, requestTimeout: 15000, headersTimeout: 10000 }, (req, res) => {
      void this.handle(req, res).catch((error) => {
        if (!res.headersSent)
          this.json(res, 400, { error: errorInfo(error) })
        else
          res.end()
      })
    })
    await new Promise<void>((done, fail) => {
      this.server!.once("error", fail)
      this.server!.listen(port, host, done)
    })
    const address = this.server.address()
    if (!address || typeof address === "string")
      throw new Error("HTTP listener failed")
    this.port = address.port
    this.url = `http://127.0.0.1:${this.port}`
    this.application.webUrl = this.url
    this.application.app.issueEmbed = (context) => {
      this.prune()
      if (this.tickets.size >= 256)
        throw new Error("Too many open extension popups")
      const token = randomToken()
      this.tickets.set(token, { expiresAt: Date.now() + 30000, context })
      return { url: `${this.url}/radar.html#ticket=${token}` }
    }
    this.application.app.on("event", this.broadcast)
    this.application.workers.on("changed", this.connectionChanged)
  }

  private connectionChanged = (): void => {
    this.broadcast({ name: "daemon.statusChanged", payload: {} })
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

  private session(req: IncomingMessage): Session | undefined {
    this.prune()
    const token = req.headers.authorization?.replace(/^Bearer /, "") ?? ""
    return this.sessions.get(token) ?? (this.requireToken ? undefined : this.anonymousSession)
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
      // The hosted Web app connects directly to this daemon; keep its origin explicit.
      if (req.headers.origin && req.headers.origin !== origin && req.headers.origin !== "https://web.newsnext.app") {
        this.json(res, 403, { error: { message: "Origin rejected" } })
        return
      }
      if (req.headers.origin === "https://web.newsnext.app") {
        res.setHeader("Access-Control-Allow-Origin", req.headers.origin)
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
      if (req.method === "POST" && req.headers["x-newsnext-client"] !== "web") {
        this.json(res, 403, { error: { message: "Missing client header" } })
        return
      }
      if (path === "/api/auth") {
        if (req.method !== "GET") {
          res.writeHead(405).end()
          return
        }
        this.json(res, 200, { requireToken: this.requireToken })
        return
      }
      if (path === "/api/login" || path === "/api/embed") {
        if (req.method !== "POST") {
          res.writeHead(405).end()
          return
        }
        const input = await this.body(req)
        let context: EmbedContext | undefined
        if (path === "/api/login" && this.requireToken) {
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
          if (typeof input.token !== "string" || !equal(input.token, this.secret)) {
            this.json(res, 401, { error: { message: "Invalid access token" } })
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
        this.sessions.set(token, { expiresAt: Date.now() + 12 * 3600000, context })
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
      if (path === "/api/rpc") {
        const input = await this.body(req)
        const params = input.params && typeof input.params === "object" && !Array.isArray(input.params) ? input.params as Record<string, unknown> : {}
        if (input.method === "app.radar") {
          if (!session.context)
            throw new Error("Radar requires an extension popup context")
          const result = await this.application.app.radar(session.context.workerId, session.context)
          this.json(res, 200, { result })
          return
        }
        if (typeof input.method !== "string" || !input.method.startsWith("app."))
          throw new Error("Method unavailable to web clients")
        let result = await this.application.app.call(input.method, params, controller.signal)
        if (input.method === "app.action" && params.name === "daemon.getStatus") {
          result = { ...result as Record<string, unknown>, insightServerOrigin: origin }
        }
        if (input.method === "app.action" && params.name === "daemon.getInsights") {
          result = this.application.insights.entries.map(entry => entry.url ? { ...entry, url: new URL(entry.url, origin).href } : entry)
        }
        this.json(res, 200, { result })
        return
      }
      if (path === "/api/insight") {
        const input = await this.body(req)
        const allowed = new Set(["history.query", "history.search", "liveWidgets.data", "liveWidgets.readSnapshot", "actions.list", "actions.execute"])
        if (!allowed.has(String(input.method)))
          throw new Error("Widget SDK method is not permitted")
        if (input.method === "actions.execute") {
          const contract = Object.values(actionContracts).find(contract => contract.name === input.name)
          if (contract?.kind !== "query")
            throw new Error("Widget SDK only permits query Actions")
        }
        const frames = []
        for await (const frame of sdkStream(input, { call: (method, params, options) => this.application.call(method, params, { signal: options.signal }), signal: controller.signal }))
          frames.push(frame)
        this.json(res, 200, { result: frames })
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
      await this.serveInsightResource(path, req, res)
      return
    }
    const webRoot = this.webRoot()
    const relative = decodeURIComponent(path)
    const isAppRoute = relative === "/" || /^\/board\/[^/]+\/?$/.test(relative)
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

  private async serveInsightResource(path: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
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
      res.setHeader("Content-Security-Policy", "sandbox allow-scripts; default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'none'")
      res.writeHead(200, { "Content-Type": `${type}${type.startsWith("text/") || type === "application/json" ? "; charset=utf-8" : ""}`, "Content-Length": body.length })
      res.end(req.method === "HEAD" ? undefined : body)
    } catch {
      res.writeHead(404).end()
    }
  }

  async close(): Promise<void> {
    this.application.webUrl = ""
    this.application.app.off("event", this.broadcast)
    this.application.workers.off("changed", this.connectionChanged)
    for (const stream of this.streams)
      stream.end()
    this.streams.clear()
    this.sessions.clear()
    this.tickets.clear()
    if (this.server?.listening) {
      this.server.closeAllConnections()
      await new Promise<void>(done => this.server!.close(() => done()))
    }
  }
}
