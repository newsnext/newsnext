import { join } from "node:path"
import { afterEach, expect, it, vi } from "vitest"
import { fixture, write } from "./helpers.ts"

const frontendOrigin = "http://127.0.0.1:3012"
afterEach(() => vi.unstubAllEnvs())

it("redirects only application documents to an external frontend and keeps backend addresses separate", async () => {
  await fixture(async ({ root, daemon }) => {
    await write(join(root, "web/index.html"), "stale UI")
    vi.stubEnv("NEWSNEXT_WEB_DIST", join(root, "web"))
    for (const path of ["/", "/index.html", "/radar.html", "/board/test?layer=next"]) {
      const response = await fetch(`${daemon.web.url}${path}`, { redirect: "manual" })
      expect(response.status).toBe(307)
      expect(response.headers.get("location")).toBe(`${frontendOrigin}${path}`)
      expect(response.headers.get("cache-control")).toBe("no-store")
      expect(await response.text()).toBe("")
    }
    const head = await fetch(`${daemon.web.url}/radar.html`, { method: "HEAD", redirect: "manual" })
    expect(head.status).toBe(307)
    expect(await head.text()).toBe("")
    for (const path of ["/@vite/client", "/src/main.ts", "/assets/missing.js", "/__newsnext_hmr"]) {
      expect((await fetch(`${daemon.web.url}${path}`)).status).toBe(404)
    }
    expect(await daemon.application.app.call("app.webAccess", {})).toMatchObject({ localAddress: daemon.web.url })
    expect(await (await fetch(`${daemon.web.url}/api/auth`)).json()).toEqual({ requireToken: false })
    const lan = await fetch(`${daemon.web.url}/board/test?layer=next`, { redirect: "manual", headers: { Host: `192.168.1.10:${daemon.web.port}` } })
    expect(lan.headers.get("location")).toBe("http://192.168.1.10:3012/board/test?layer=next")
  }, { frontendOrigin })
})

it("issues popup URLs at the frontend origin while authenticating single-use tickets at the daemon", async () => {
  await fixture(async ({ daemon }) => {
    const context = { browserId: "browser-session", tabId: 42, url: "https://example.com/article" }
    const popup = new URL(daemon.application.app.issueEmbed!(context).url)
    expect(popup.origin).toBe(frontendOrigin)
    expect(popup.pathname).toBe("/radar.html")
    const ticket = new URLSearchParams(popup.hash.slice(1)).get("ticket")
    const post = (path: string, body: unknown, token?: string) => fetch(`${daemon.web.url}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    })
    const response = await post("/api/embed", { ticket })
    expect(response.status).toBe(200)
    const { token } = await response.json() as { token: string }
    expect((await post("/api/embed", { ticket })).status).toBe(401)
    const request = vi.spyOn(daemon.client, "request").mockResolvedValue({ ok: true })
    expect((await post("/api/rpc", { method: "app.state" }, token)).status).toBe(200)
    expect(request).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ popup: context }))
  }, { frontendOrigin })
})

it("serves sandboxed Insight resources without contacting the external frontend", async () => {
  await fixture(async ({ daemon }) => {
    for (const path of ["/insights/newsnext.js", "/insights/newsnext.css", "/insights/test/index.html"]) {
      const response = await fetch(`${daemon.web.url}${path}`)
      expect(response.status).toBe(200)
      expect(response.headers.get("content-security-policy")).toContain("connect-src 'none'")
      expect(response.headers.get("location")).toBeNull()
      await response.body!.cancel()
    }
    await daemon.application.app.call("app.updateWebAccess", { enabled: false, lanAccess: false, requirePassword: false })
    expect((await fetch(daemon.web.url, { redirect: "manual" })).status).toBe(403)
    expect(new URL(daemon.application.app.issueEmbed!({ browserId: "browser", tabId: 1, url: "https://example.com" }).url).origin).toBe(frontendOrigin)
  }, { frontendOrigin, setup: async (root) => {
    await write(join(root, "insights/test/insight.json"), { title: "Test" })
    await write(join(root, "insights/test/index.html"), "<html><head></head><body>Custom Insight</body></html>")
  } })
})

it.each(["file:///tmp/ui", "http://user@localhost:3012", "http://localhost:3012/path", "http://localhost:3012/?secret=value"])("rejects invalid frontend configuration and releases the daemon: %s", async (frontendOrigin) => {
  await expect(fixture(async () => {}, { frontendOrigin })).rejects.toThrow("Frontend address must be an HTTP or HTTPS origin")
})
