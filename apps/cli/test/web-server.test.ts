import { randomBytes } from "node:crypto"
import { readFile } from "node:fs/promises"
import { request } from "node:http"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { fixture, write } from "./helpers.ts"

it.each([false, true])("requires the private desktop session for local WebView origins with requireToken=%s", async (requireToken) => {
  const token = randomBytes(32).toString("base64url")
  await fixture(async ({ daemon }) => {
    for (const origin of ["null", "views://web"]) {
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
  }, { desktopToken: token, setup: root => write(join(root, "web-server.json"), { requireToken }) })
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
  await fixture(async ({ root, daemon }) => {
    const base = daemon.web.url
    const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web", ...headers }, body: JSON.stringify(body) })
    expect(await (await fetch(`${base}/api/auth`)).json()).toEqual({ requireToken: false })
    await expect(readFile(join(root, "web-access-token"))).rejects.toMatchObject({ code: "ENOENT" })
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

it("restores token login when requireToken is enabled", async () => {
  await fixture(async ({ root, daemon }) => {
    const base = daemon.web.url
    const post = (path: string, body: unknown, token?: string) => fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
    expect(await (await fetch(`${base}/api/auth`)).json()).toEqual({ requireToken: true })
    expect((await post("/api/rpc", { method: "app.state" })).status).toBe(401)
    expect((await post("/api/login", { token: "incorrect" })).status).toBe(401)
    const master = (await readFile(join(root, "web-access-token"), "utf8")).trim()
    const auth = await (await post("/api/login", { token: master })).json() as { token: string }
    expect(typeof auth.token).toBe("string")
    expect((await post("/api/rpc", { method: "app.state" }, auth.token)).status).toBe(200)
  }, { setup: async root => write(join(root, "web-server.json"), { requireToken: true }) })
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
  await fixture(async ({ root, daemon }) => {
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
    const headers = { "Origin": origin, "Content-Type": "application/json", "X-NewsNext-Client": "web" }
    const auth = await fetch(`${daemon.web.url}/api/auth`, { headers: { Origin: origin } })
    expect(await auth.json()).toEqual({ requireToken: true })
    expect(auth.headers.get("access-control-allow-origin")).toBe(origin)
    const denied = await fetch(`${daemon.web.url}/api/rpc`, { method: "POST", headers, body: JSON.stringify({ method: "app.state" }) })
    expect(denied.status).toBe(401)
    expect(denied.headers.get("access-control-allow-origin")).toBe(origin)
    const token = (await readFile(join(root, "web-access-token"), "utf8")).trim()
    const login = await fetch(`${daemon.web.url}/api/login`, { method: "POST", headers, body: JSON.stringify({ token }) })
    const session = await login.json() as { token: string }
    const rpc = await fetch(`${daemon.web.url}/api/rpc`, { method: "POST", headers: { ...headers, Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ method: "app.state" }) })
    expect(rpc.status).toBe(200)
    expect(rpc.headers.get("access-control-allow-origin")).toBe(origin)
    const events = await fetch(`${daemon.web.url}/api/events`, { headers: { Origin: origin, Authorization: `Bearer ${session.token}` } })
    expect(events.status).toBe(200)
    expect(events.headers.get("access-control-allow-origin")).toBe(origin)
    await events.body!.cancel()
  }, { setup: async root => write(join(root, "web-server.json"), { requireToken: true }) })
})
