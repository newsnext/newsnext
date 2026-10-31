import { Buffer } from "node:buffer"
import { randomBytes } from "node:crypto"
import { mkdir, readFile, stat } from "node:fs/promises"
import { createServer, request } from "node:http"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { startDaemon } from "../src/daemon.ts"
import { fixture, write } from "./helpers.ts"

const lanHost = (base: string): string => `192.0.2.1:${new URL(base).port}`

const WEB_PASSWORD = "test-password"
async function webSettings(root: string, requireToken = true) {
  await write(join(root, "web-server.json"), { requireToken })
  if (requireToken) await write(join(root, "runtime/web/password-hash"), await Bun.password.hash(WEB_PASSWORD, { algorithm: "argon2id" }))
}

it.each([false, true])("requires the private desktop session for local WebView origins with requireToken=%s", async (requireToken) => {
  const token = randomBytes(32).toString("base64url")
  await fixture(async ({ daemon }) => {
    for (const origin of ["null", "mygo://localhost", "http://mygo.localhost"]) {
      const url = `${daemon.web.url}/api/rpc`
      const preflight = await fetch(url, { method: "OPTIONS", headers: { "Origin": origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type,x-newsnext-client" } })
      expect(preflight.status).toBe(204)
      expect(preflight.headers.get("access-control-allow-origin")).toBe(origin)
      for (const credential of [undefined, "wrong-session", token]) {
        const response = await fetch(url, { method: "POST", headers: { "Origin": origin, "Content-Type": "application/json", "X-NewsNext-Client": "web", ...(credential ? { Authorization: `Bearer ${credential}` } : {}) }, body: JSON.stringify({ method: "app.state" }) })
        expect(response.status).toBe(credential === token ? 200 : 403)
      }
      const events = await fetch(`${daemon.web.url}/api/events`, { headers: { Origin: origin, Authorization: `Bearer ${token}` } })
      expect(events.status).toBe(200)
      await events.body!.cancel()
    }
    expect((await fetch(`${daemon.web.url}/api/auth`)).status).toBe(200)
    expect((await fetch(`${daemon.web.url}/api/auth`, { headers: { Origin: "https://example.com", Authorization: `Bearer ${token}` } })).status).toBe(403)
  }, { desktopToken: token, setup: root => webSettings(root, requireToken) })
})

it("accepts direct desktop requests only from the exact Vite origin with the private session", async () => {
  const token = randomBytes(32).toString("base64url")
  const frontendOrigin = "http://127.0.0.1:3012"
  await fixture(async ({ daemon }) => {
    for (const origin of [frontendOrigin, "http://127.0.0.1:3013"]) {
      for (const credential of [token, "wrong-session"]) {
        const response = await fetch(`${daemon.web.url}/api/rpc`, {
          method: "POST",
          headers: { "Origin": origin, "Authorization": `Bearer ${credential}`, "Content-Type": "application/json", "X-NewsNext-Client": "web" },
          body: JSON.stringify({ method: "app.state" }),
        })
        expect(response.status).toBe(origin === frontendOrigin && credential === token ? 200 : 403)
      }
    }
  }, { desktopToken: token, frontendOrigin })
})

it("serves Board deep links and refreshes without falling back for assets or APIs", async () => {
  try {
    await fixture(async ({ root, daemon }) => {
      const html = "<!doctype html><div id='root'>NewsNext</div>"
      const web = join(root, "web")
      await write(join(web, "index.html"), html)
      await write(join(web, "radar.html"), "<title>Radar</title>")
      vi.stubEnv("NEWSNEXT_WEB_DIST", web)
      for (const path of ["/", "/board/example", "/board/example/?layer=next"]) {
        const response = await fetch(`${daemon.web.url}${path}`)
        expect(response.status).toBe(200)
        expect(response.headers.get("content-type")).toBe("text/html")
        expect(response.headers.get("cache-control")).toBe("no-store")
        expect(await response.text()).toBe(html)
      }
      const head = await fetch(`${daemon.web.url}/board/example`, { method: "HEAD" })
      expect(head.status).toBe(200)
      expect(await head.text()).toBe("")
      expect(await (await fetch(`${daemon.web.url}/radar.html`)).text()).toBe("<title>Radar</title>")
      expect((await fetch(`${daemon.web.url}/assets/missing.js`)).status).toBe(404)
      expect((await fetch(`${daemon.web.url}/api/state`)).status).toBe(405)
    })
  } finally {
    vi.unstubAllEnvs()
  }
})

it("opens Web RPC and events without a token while preserving popup context and origin checks", async () => {
  await fixture(async ({ daemon }) => {
    const base = daemon.web.url
    const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web", ...headers }, body: JSON.stringify(body) })
    expect(await (await fetch(`${base}/api/auth`)).json()).toEqual({ requireToken: false })
    expect((await post("/api/rpc", { method: "app.state" })).status).toBe(200)
    expect((await post("/api/rpc", { method: "app.state" }, { Authorization: "Bearer expired-session" })).status).toBe(200)
    expect((await post("/api/rpc", { method: "app.radar" })).status).toBe(400)
    expect((await post("/api/embed", { ticket: "invalid-ticket" })).status).toBe(401)
    expect((await post("/api/rpc", { method: "app.state" }, { Origin: "https://example.com" })).status).toBe(403)
    expect((await post("/api/rpc", { method: "app.state" }, { "X-NewsNext-Client": "" })).status).toBe(403)
    const controller = new AbortController()
    try {
      const events = await fetch(`${base}/api/events`, { signal: controller.signal })
      expect(events.status).toBe(200)
      const reader = events.body!.getReader()
      expect(new TextDecoder().decode((await reader.read()).value)).toContain(": connected")
      await reader.cancel()
    } finally {
      controller.abort()
    }
  })
})

it("requires password login for LAN access when enabled", async () => {
  await fixture(async ({ daemon }) => {
    const base = daemon.web.url
    const post = (path: string, body: unknown, token?: string) => fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web", "Host": lanHost(base), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
    expect(await (await fetch(`${base}/api/auth`, { headers: { Host: lanHost(base) } })).json()).toEqual({ requireToken: true })
    expect((await post("/api/rpc", { method: "app.state" })).status).toBe(401)
    expect((await post("/api/login", { token: "incorrect" })).status).toBe(401)
    const auth = await (await post("/api/login", { token: WEB_PASSWORD })).json() as { token: string }
    expect(typeof auth.token).toBe("string")
    expect((await post("/api/rpc", { method: "app.state" }, auth.token)).status).toBe(200)
  }, { setup: root => webSettings(root) })
})

it("advertises the request origin for Widget status and Insight URLs", async () => {
  await fixture(async ({ daemon }) => {
    const base = daemon.web.url
    const port = new URL(base).port
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, `192.168.1.10:${port}`]) {
      const origin = `http://${host}`
      const action = async (name: string) => {
        const response = await new Promise<{ status: number | undefined, body: string }>((resolve, reject) => {
          const req = request(`${base}/api/rpc`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web", "Host": host, "Origin": origin },
          }, (res) => {
            let body = ""
            res.setEncoding("utf8")
            res.on("data", chunk => body += chunk)
            res.on("error", reject)
            res.on("end", () => resolve({ status: res.statusCode, body }))
          })
          req.on("error", reject)
          req.end(JSON.stringify({ method: "app.action", params: { name, input: {} } }))
        })
        expect(response.status, `${host}: ${response.body}`).toBe(200)
        return (JSON.parse(response.body) as { result: unknown }).result
      }
      expect(await action("daemon.getStatus")).toMatchObject({ state: "connected", insightServerOrigin: origin })
      const insights = await action("daemon.getInsights") as { id: string, url?: string }[]
      expect(insights.find(insight => insight.id === "clock")?.url).toBeDefined()
      for (const insight of insights) {
        if (insight.url) expect(new URL(insight.url).origin).toBe(origin)
      }
    }
    const widget = async (method: string) => {
      const response = await fetch(`${base}/api/insight`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web" },
        body: JSON.stringify({ version: 1, method, insightId: "clock", cardIds: [], params: {} }),
      })
      expect(response.status).toBe(200)
      return (await response.json() as { result: unknown[] }).result[0]
    }
    expect(await widget("liveWidgets.readSnapshot")).toBeNull()
    expect(await widget("liveWidgets.data")).toMatchObject({ queries: {}, errors: [] })
  }, { setup: async (root) => {
    await write(join(root, "insights/clock/insight.json"), { title: "Clock" })
    await write(join(root, "insights/clock/index.html"), "<main>Clock</main>")
  } })
})

it("allows the hosted Web origin with explicit preflights and preserves token enforcement", async () => {
  await fixture(async ({ daemon }) => {
    const origin = "https://web.newsnext.app"
    const preflight = (requestOrigin: string, method = "POST", headers = "authorization,content-type,x-newsnext-client") => fetch(`${daemon.web.url}/api/rpc`, {
      method: "OPTIONS",
      headers: { "Origin": requestOrigin, "Access-Control-Request-Method": method, "Access-Control-Request-Headers": headers },
    })
    const allowed = await preflight(origin)
    expect(allowed.status).toBe(204)
    expect(allowed.headers.get("access-control-allow-origin")).toBe(origin)
    expect(allowed.headers.get("access-control-allow-credentials")).toBeNull()
    expect((await preflight("https://web.newsnext.app.evil.example")).status).toBe(403)
    expect((await preflight("null")).status).toBe(403)
    expect((await preflight(origin, "DELETE")).status).toBe(403)
    expect((await preflight(origin, "POST", "x-unexpected")).status).toBe(403)
    const headers = { "Host": lanHost(daemon.web.url), "Origin": origin, "Content-Type": "application/json", "X-NewsNext-Client": "web" }
    const auth = await fetch(`${daemon.web.url}/api/auth`, { headers: { Origin: origin, Host: lanHost(daemon.web.url) } })
    expect(await auth.json()).toEqual({ requireToken: true })
    expect(auth.headers.get("access-control-allow-origin")).toBe(origin)
    const denied = await fetch(`${daemon.web.url}/api/rpc`, { method: "POST", headers, body: JSON.stringify({ method: "app.state" }) })
    expect(denied.status).toBe(401)
    expect(denied.headers.get("access-control-allow-origin")).toBe(origin)
    const login = await fetch(`${daemon.web.url}/api/login`, { method: "POST", headers, body: JSON.stringify({ token: WEB_PASSWORD }) })
    const session = await login.json() as { token: string }
    const rpc = await fetch(`${daemon.web.url}/api/rpc`, { method: "POST", headers: { ...headers, Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ method: "app.state" }) })
    expect(rpc.status).toBe(200)
    expect(rpc.headers.get("access-control-allow-origin")).toBe(origin)
    const events = await fetch(`${daemon.web.url}/api/events`, { headers: { Host: lanHost(daemon.web.url), Origin: origin, Authorization: `Bearer ${session.token}` } })
    expect(events.status).toBe(200)
    expect(events.headers.get("access-control-allow-origin")).toBe(origin)
    await events.body!.cancel()
  }, { setup: root => webSettings(root) })
})

it("applies LAN and password settings live, persists hashes and revokes Web sessions without breaking desktop or popup access", async () => {
  const desktopToken = randomBytes(32).toString("base64url")
  await fixture(async ({ root, daemon }) => {
    const base = daemon.web.url
    const post = (path: string, body: unknown, token?: string) => fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web", "Host": lanHost(base), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
    const rpc = (method: string, params = {}, token?: string) => post("/api/rpc", { method, params }, token)
    expect(await (await rpc("app.webAccess")).json()).toMatchObject({ result: { localAddress: base, lanAccess: false, requirePassword: false, hasPassword: false } })
    const popup = daemon.application.app.issueEmbed!({ browserId: "test", tabId: 1, url: "https://example.com" })
    const ticket = new URLSearchParams(new URL(popup.url).hash.slice(1)).get("ticket")
    const popupToken = (await (await post("/api/embed", { ticket })).json() as { token: string }).token
    const update = await rpc("app.updateWebAccess", { lanAccess: true, requirePassword: true, password: "first-password" })
    expect(update.status).toBe(200)
    const settings = await update.json() as { result: { addresses: string[] } }
    expect(settings).toMatchObject({ result: { lanAccess: true, requirePassword: true, hasPassword: true } })
    for (const address of settings.result.addresses) {
      const response = await new Promise<{ status: number | undefined, body: string }>((resolve, reject) => {
        const req = request(`${address}/api/auth`, (res) => {
          let body = ""
          res.setEncoding("utf8")
          res.on("data", chunk => body += chunk)
          res.on("end", () => resolve({ status: res.statusCode, body }))
        })
        req.on("error", reject)
        req.end()
      })
      expect(response.status, `${address}: ${response.body}`).toBe(200)
    }
    expect(await (await fetch(`${base}/api/auth`, { headers: { Host: lanHost(base) } })).json()).toEqual({ requireToken: true })
    expect((await rpc("app.state")).status).toBe(401)
    expect((await post("/api/login", { token: "wrong-password" })).status).toBe(401)
    const login = await post("/api/login", { token: "first-password" })
    expect(login.status).toBe(200)
    const session = (await login.json() as { token: string }).token
    expect((await rpc("app.state", {}, session)).status).toBe(200)
    expect((await rpc("app.state", {}, popupToken)).status).toBe(200)
    expect((await rpc("app.updateWebAccess", { lanAccess: false, requirePassword: false }, popupToken)).status).toBe(400)
    const changed = await rpc("app.updateWebAccess", { lanAccess: false, requirePassword: true, password: "second-password" }, session)
    expect(changed.status).toBe(200)
    expect(await changed.json()).toMatchObject({ result: { lanAccess: false, addresses: [] } })
    expect((await rpc("app.state", {}, session)).status).toBe(401)
    expect((await rpc("app.state", {}, popupToken)).status).toBe(200)
    expect((await rpc("app.state", {}, desktopToken)).status).toBe(200)
    expect((await post("/api/login", { token: "first-password" })).status).toBe(401)
    expect((await post("/api/login", { token: "second-password" })).status).toBe(200)
    const stored = await readFile(join(root, "runtime/web/password-hash"), "utf8")
    expect(stored).toMatch(/^\$argon2id\$/)
    expect(stored).not.toContain("second-password")
    expect(JSON.parse(await readFile(join(root, "web-server.json"), "utf8"))).toMatchObject({ host: "127.0.0.1", requireToken: true })
    expect(JSON.stringify(await (await rpc("app.webAccess", {}, desktopToken)).json())).not.toContain(stored.trim())
    const keep = await rpc("app.updateWebAccess", { lanAccess: false, requirePassword: false }, desktopToken)
    expect(keep.status).toBe(200)
    expect((await rpc("app.state")).status).toBe(200)
    expect((await rpc("app.updateWebAccess", { lanAccess: false, requirePassword: true }, desktopToken)).status).toBe(200)
    expect((await post("/api/login", { token: "second-password" })).status).toBe(200)
    expect((await stat(join(root, "runtime/web/password-hash"))).mode & 0o777).toBe(0o600)
    await daemon.close()
    const restarted = await startDaemon({ database: daemon.application.config.database, root, endpoint: daemon.endpoint })
    try {
      expect(await restarted.application.app.call("app.webAccess", {})).toMatchObject({ lanAccess: false, requirePassword: true, hasPassword: true })
      const login = await fetch(`${restarted.web.url}/api/login`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web", "Host": lanHost(restarted.web.url) }, body: JSON.stringify({ token: "second-password" }) })
      expect(login.status).toBe(200)
    } finally {
      await restarted.close()
    }
  }, { desktopToken })
})

it("rejects invalid passwords and read-only changes without changing access", async () => {
  await fixture(async ({ daemon }) => {
    for (const input of [{ lanAccess: true, requirePassword: true }, { lanAccess: true, requirePassword: true, password: "short" }])
      await expect(daemon.application.app.call("app.updateWebAccess", input)).rejects.toThrow(/password/i)
    expect(await daemon.application.app.call("app.webAccess", {})).toMatchObject({ lanAccess: false, requirePassword: false, hasPassword: false })
  })
  await fixture(async ({ daemon }) => {
    await expect(daemon.application.app.call("app.updateWebAccess", { lanAccess: true, requirePassword: false })).rejects.toThrow("read-only")
  }, { readonly: true })
})

it("restores the listener and password after settings persistence fails", async () => {
  await fixture(async ({ root, daemon }) => {
    await mkdir(join(root, "web-server.json"))
    await expect(daemon.application.app.call("app.updateWebAccess", { lanAccess: true, requirePassword: true, password: "unsaved-password" })).rejects.toThrow()
    expect(await daemon.application.app.call("app.webAccess", {})).toMatchObject({ lanAccess: false, requirePassword: false, hasPassword: false })
    await expect(readFile(join(root, "runtime/web/password-hash"))).rejects.toMatchObject({ code: "ENOENT" })
    expect(await (await fetch(`${daemon.web.url}/api/auth`)).json()).toEqual({ requireToken: false })
  })
})

it("disables browser pages and existing Web sessions while keeping desktop and Radar available", async () => {
  const desktopToken = randomBytes(32).toString("base64url")
  await fixture(async ({ root, endpoint, daemon }) => {
    const base = daemon.web.url
    const post = (path: string, body: unknown, token?: string) => fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
    const rpc = (method: string, params = {}, token?: string) => post("/api/rpc", { method, params }, token)
    const browserSession = (await (await post("/api/login", {})).json() as { token: string }).token
    const popup = daemon.application.app.issueEmbed!({ browserId: "test", tabId: 1, url: "https://example.com" })
    const ticket = new URLSearchParams(new URL(popup.url).hash.slice(1)).get("ticket")
    const popupSession = (await (await post("/api/embed", { ticket })).json() as { token: string }).token
    const update = await rpc("app.updateWebAccess", { enabled: false, lanAccess: true, requirePassword: false }, desktopToken)
    expect(update.status).toBe(200)
    expect(await update.json()).toMatchObject({ result: { enabled: false, lanAccess: true, addresses: [] } })
    for (const path of ["/", "/index.html", "/board/example", "/api/auth"])
      expect((await fetch(`${base}${path}`)).status).toBe(403)
    expect((await post("/api/login", {})).status).toBe(403)
    expect((await rpc("app.state")).status).toBe(401)
    expect((await rpc("app.state", {}, browserSession)).status).toBe(401)
    expect((await rpc("app.state", {}, popupSession)).status).toBe(200)
    expect((await rpc("app.state", {}, desktopToken)).status).toBe(200)
    const embed = daemon.application.app.issueEmbed!({ browserId: "test", tabId: 1, url: "https://example.com" })
    expect((await post("/api/embed", { ticket: new URLSearchParams(new URL(embed.url).hash.slice(1)).get("ticket") })).status).toBe(200)
    const image = vi.spyOn(daemon.application.app, "image").mockResolvedValue({ type: "image/png", body: Buffer.from("image") })
    expect((await post("/api/image", { url: "https://example.com/image.png" }, desktopToken)).status).toBe(200)
    image.mockRestore()
    await daemon.close()
    const restarted = await startDaemon({ database: daemon.application.config.database, root, endpoint, desktopToken })
    try {
      expect(await restarted.application.app.call("app.webAccess", {})).toMatchObject({ enabled: false, lanAccess: true })
      expect((await fetch(`${restarted.web.url}/api/auth`)).status).toBe(403)
      const restored = await restarted.application.app.call("app.updateWebAccess", { enabled: true, lanAccess: true, requirePassword: false })
      expect(restored).toMatchObject({ enabled: true, lanAccess: true })
      expect((await fetch(`${restarted.web.url}/api/auth`)).status).toBe(200)
      expect(JSON.parse(await readFile(join(root, "web-server.json"), "utf8"))).toMatchObject({ enabled: true, host: "0.0.0.0" })
    } finally {
      await restarted.close()
    }
  }, { desktopToken })
})

it("requires a password for LAN addresses while loopback is password-free and local sessions stay local", async () => {
  await fixture(async ({ daemon }) => {
    const base = daemon.web.url
    const call = (path: string, host: string, body?: unknown, token?: string) => fetch(`${base}${path}`, { method: body ? "POST" : "GET", headers: { "Host": host, "Content-Type": "application/json", "X-NewsNext-Client": "web", "X-Forwarded-For": "127.0.0.1", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    const remote = lanHost(base)
    const local = `localhost:${new URL(base).port}`
    expect(await (await call("/api/auth", local)).json()).toEqual({ requireToken: false })
    expect(await (await call("/api/auth", new URL(base).host)).json()).toEqual({ requireToken: false })
    expect((await call("/api/rpc", local, { method: "app.state" })).status).toBe(200)
    expect(await (await call("/api/auth", remote)).json()).toEqual({ requireToken: true })
    expect((await call("/api/rpc", remote, { method: "app.state" })).status).toBe(401)
    const localSession = (await (await call("/api/login", local, {})).json() as { token: string }).token
    expect((await call("/api/rpc", remote, { method: "app.state" }, localSession)).status).toBe(401)
    const remoteSession = (await (await call("/api/login", remote, { token: WEB_PASSWORD })).json() as { token: string }).token
    expect((await call("/api/rpc", remote, { method: "app.state" }, remoteSession)).status).toBe(200)
    const events = await call("/api/events", local)
    expect(events.status).toBe(200)
    await events.body!.cancel()
  }, { setup: root => webSettings(root) })
})

async function occupiedPort() {
  const server = createServer()
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
  const port = (server.address() as { port: number }).port
  const close = () => new Promise<void>(resolve => server.close(() => resolve()))
  return { port, close }
}

it("changes the Web port live, notifies clients on the old connection and restores the configured port after restart", async () => {
  await fixture(async ({ root, endpoint, daemon }) => {
    const oldAddress = daemon.web.url
    const spare = await occupiedPort()
    await spare.close()
    const events = await fetch(`${oldAddress}/api/events`)
    const changes = events.text()
    const response = await fetch(`${oldAddress}/api/rpc`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web" }, body: JSON.stringify({ method: "app.updateWebAccess", params: { port: spare.port, lanAccess: true, requirePassword: false } }) })
    expect(response.status).toBe(200)
    const nextAddress = `http://127.0.0.1:${spare.port}`
    const frame = await response.json() as { result: { addresses: string[] } }
    expect(frame).toMatchObject({ result: { port: spare.port, localAddress: nextAddress } })
    expect(frame.result.addresses.every(address => new URL(address).port === String(spare.port))).toBe(true)
    expect(await changes).toContain(`"name":"app.webServerChanged","payload":{"port":${spare.port}}`)
    expect((await fetch(`${nextAddress}/api/auth`)).status).toBe(200)
    await expect(fetch(`${oldAddress}/api/auth`, { signal: AbortSignal.timeout(1000) })).rejects.toThrow()
    expect(daemon.application.webUrl).toBe(nextAddress)
    expect(daemon.application.app.issueEmbed!({ browserId: "test", tabId: 1, url: "https://example.com" }).url).toMatch(new RegExp(`^${nextAddress}/radar`))
    expect(JSON.parse(await readFile(join(root, "web-server.json"), "utf8"))).toMatchObject({ port: spare.port })
    await daemon.close()
    vi.stubEnv("NEWSNEXT_WEB_PORT", undefined)
    try {
      const restarted = await startDaemon({ database: daemon.application.config.database, root, endpoint })
      try {
        expect(restarted.web.port).toBe(spare.port)
        expect((await fetch(`${nextAddress}/api/auth`)).status).toBe(200)
      } finally {
        await restarted.close()
      }
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

it("keeps the old listener when a port is occupied, invalid, managed or cannot be persisted", async () => {
  const occupied = await occupiedPort()
  try {
    await fixture(async ({ root, daemon }) => {
      const original = daemon.web.url
      const update = (port: unknown) => daemon.application.app.call("app.updateWebAccess", { port, lanAccess: false, requirePassword: false })
      for (const port of [0, -1, 65536, 1.5, "7333"])
        await expect(update(port)).rejects.toThrow("Port must be an integer")
      await expect(update(occupied.port)).rejects.toThrow()
      expect(daemon.web.url).toBe(original)
      expect((await fetch(`${original}/api/auth`)).status).toBe(200)
      vi.stubEnv("NEWSNEXT_WEB_PORT", String(daemon.web.port))
      try {
        await expect(update(occupied.port)).rejects.toThrow("managed by NEWSNEXT_WEB_PORT")
      } finally {
        vi.unstubAllEnvs()
      }
      const spare = await occupiedPort()
      await spare.close()
      await mkdir(join(root, "web-server.json"))
      await expect(update(spare.port)).rejects.toThrow()
      expect(daemon.web.url).toBe(original)
      expect((await fetch(`${original}/api/auth`)).status).toBe(200)
      await expect(fetch(`http://127.0.0.1:${spare.port}/api/auth`, { signal: AbortSignal.timeout(1000) })).rejects.toThrow()
    })
  } finally {
    await occupied.close()
  }
})

it("checks port availability before applying without changing or reserving the service", async () => {
  const occupied = await occupiedPort()
  try {
    await fixture(async ({ daemon }) => {
      const original = daemon.web.url
      const originalPort = daemon.web.port
      const check = (port: unknown) => daemon.application.app.call("app.checkWebPort", { port })
      expect(await check(occupied.port)).toEqual({ port: occupied.port, available: false, reason: "inUse" })
      expect(await check(originalPort)).toEqual({ port: originalPort, available: true })
      for (const port of [0, 65536, "7333"])
        await expect(check(port)).rejects.toThrow("Port must be an integer")
      const spare = await occupiedPort()
      await spare.close()
      expect(await check(spare.port)).toEqual({ port: spare.port, available: true })
      expect(daemon.web.url).toBe(original)
      expect((await fetch(`${original}/api/auth`)).status).toBe(200)
      const response = await fetch(`${original}/api/rpc`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web" }, body: JSON.stringify({ method: "app.checkWebPort", params: { port: spare.port } }) })
      expect(await response.json()).toEqual({ result: { port: spare.port, available: true } })
      await daemon.application.app.call("app.updateWebAccess", { port: spare.port, lanAccess: false, requirePassword: false })
      expect(daemon.web.port).toBe(spare.port)
      expect((await fetch(`${daemon.web.url}/api/auth`)).status).toBe(200)
    })
  } finally {
    await occupied.close()
  }
})

it("rejects password protection without a configured hash", async () => {
  await expect(fixture(async () => {}, { setup: root => write(join(root, "web-server.json"), { requireToken: true }) })).rejects.toThrow("password is not configured")
})

it("bounds JSON bodies and keeps the server usable after a rejected request", async () => {
  await fixture(async ({ daemon }) => {
    const post = (body: string) => fetch(`${daemon.web.url}/api/rpc`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web" }, body })
    for (const body of ["[]", "null", "{invalid"]) expect((await post(body)).status).toBe(400)
    expect((await post(JSON.stringify({ value: "x".repeat(2 * 1024 * 1024) }))).status).toBe(413)
    expect((await post(JSON.stringify({ method: "app.state" }))).status).toBe(200)
  })
})

it("cancels application work when the HTTP client disconnects", async () => {
  await fixture(async ({ daemon }) => {
    const started = Promise.withResolvers<AbortSignal>()
    vi.spyOn(daemon.client, "request").mockImplementation(async (_input, context) => {
      const signal = context!.signal!
      started.resolve(signal)
      return new Promise(resolve => signal.addEventListener("abort", () => resolve(null), { once: true }))
    })
    const controller = new AbortController()
    const response = fetch(`${daemon.web.url}/api/rpc`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web" }, body: JSON.stringify({ method: "app.state" }), signal: controller.signal })
    const rejected = expect(response).rejects.toThrow()
    const signal = await started.promise
    controller.abort()
    await rejected
    await vi.waitFor(() => expect(signal.aborted).toBe(true))
  })
})

it("releases cancelled SSE subscriptions before accepting new ones", async () => {
  await fixture(async ({ daemon }) => {
    for (let index = 0; index < 130; index++) {
      const response = await fetch(`${daemon.web.url}/api/events`)
      expect(response.status).toBe(200)
      const reader = response.body!.getReader()
      expect(new TextDecoder().decode((await reader.read()).value)).toContain(": connected")
      await reader.cancel()
    }
  })
})

it("injects Insight stylesheets through HTML parsing without duplicate links", async () => {
  await fixture(async ({ root, daemon }) => {
    const path = join(root, "insights/styled/index.html")
    for (const head of ["<HEAD></HEAD>", "<head><link rel='stylesheet' HREF = '/insights/newsnext.css'></head>", "<head><link rel='stylesheet' href='../newsnext.css'></head>"]) {
      await write(path, `<!doctype html><html>${head}<body>Widget</body></html>`)
      const response = await fetch(`${daemon.web.url}/insights/styled/index.html`)
      expect(response.status).toBe(200)
      const html = await response.text()
      expect(html.match(/newsnext\.css/g)).toHaveLength(1)
      expect(html).toContain("Widget")
    }
  }, { setup: async (root) => {
    await write(join(root, "insights/styled/insight.json"), { title: "Styled" })
    await write(join(root, "insights/styled/index.html"), "<html><head></head><body>Widget</body></html>")
  } })
})
