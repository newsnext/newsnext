import type { RadarWindowConnection } from "@newsnext/application/radar/window"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { browser, fixture, write } from "./helpers.ts"

it("opens a native Radar window without returning its credentials to the browser", async () => {
  let connection: RadarWindowConnection | undefined
  const openRadar = vi.fn(async (value: RadarWindowConnection) => {
    connection = value
  })
  await fixture(async ({ daemon, endpoint }) => {
    const client = await browser(endpoint, "issuer")
    try {
      expect(await client.peer.call("browser.openRadar", { tabId: 7, url: "https://example.com/article", title: "Article" })).toBeNull()
      expect(openRadar).toHaveBeenCalledOnce()
      expect(connection).toMatchObject({ backend: daemon.web.url, token: expect.any(String) })
      expect(connection!.token).not.toBe("main-session")
      const radar = vi.spyOn(daemon.application.app, "radar").mockResolvedValue([])
      const response = await fetch(`${connection!.backend}/api/rpc`, {
        method: "POST",
        headers: { "Origin": "mygo://localhost", "Authorization": `Bearer ${connection!.token}`, "Content-Type": "application/json", "X-NewsNext-Client": "web" },
        body: JSON.stringify({ method: "app.radar", params: { browserId: "other", tabId: 99, url: "https://other.com" } }),
      })
      expect(response.status).toBe(200)
      expect(radar).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ tabId: 7, url: "https://example.com/article", title: "Article" }))
      expect(radar.mock.calls[0]![0]).not.toBe("other")
      await expect(client.peer.call("app.state", {})).rejects.toThrow("not allowed")
    } finally {
      client.peer.destroy()
    }
  }, { desktopToken: "main-session", onOpenRadar: openRadar })
})

it("revokes a window session when the native host rejects opening", async () => {
  let connection: RadarWindowConnection | undefined
  await fixture(async ({ daemon, endpoint }) => {
    const client = await browser(endpoint, "issuer")
    try {
      await expect(client.peer.call("browser.openRadar", { tabId: 1, url: "https://example.com" })).rejects.toThrow("Window unavailable")
      const response = await fetch(`${daemon.web.url}/api/rpc`, {
        method: "POST",
        headers: { "Origin": "mygo://localhost", "Authorization": `Bearer ${connection!.token}`, "Content-Type": "application/json", "X-NewsNext-Client": "web" },
        body: JSON.stringify({ method: "app.state" }),
      })
      expect(response.status).toBe(403)
    } finally {
      client.peer.destroy()
    }
  }, { desktopToken: "main-session", onOpenRadar: async (value) => {
    connection = value
    throw new Error("Window unavailable")
  } })
})

it("reports an unavailable desktop host without starting an App", async () => {
  await fixture(async ({ endpoint }) => {
    const client = await browser(endpoint, "issuer")
    try {
      await expect(client.peer.call("browser.openRadar", { tabId: 1, url: "https://example.com" })).rejects.toThrow("NewsNext desktop app")
    } finally {
      client.peer.destroy()
    }
  })
})

it("closes the previous Radar event stream when replacing its session", async () => {
  await fixture(async ({ daemon }) => {
    const context = { browserId: "issuer", tabId: 1, url: "https://example.com" }
    const previous = daemon.web.connectRadar(context)
    const headers = { Origin: "mygo://localhost", Authorization: `Bearer ${previous.token}` }
    const response = await fetch(`${daemon.web.url}/api/events`, { headers })
    expect(response.status).toBe(200)
    const reader = response.body!.getReader()
    try {
      expect((await reader.read()).done).toBe(false)
      const current = daemon.web.connectRadar(context)
      expect(current.token).not.toBe(previous.token)
      expect(await reader.read()).toMatchObject({ done: true })
      expect((await fetch(`${daemon.web.url}/api/events`, { headers })).status).toBe(403)
      const currentEvents = await fetch(`${daemon.web.url}/api/events`, { headers: { ...headers, Authorization: `Bearer ${current.token}` } })
      expect(currentEvents.status).toBe(200)
      await currentEvents.body!.cancel()
    } finally {
      await reader.cancel()
    }
  }, { desktopToken: "main-session" })
})

it.each([false, true])("orders overlapping Radar opens when the first host call fails: %s", async (failFirst) => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const connections: RadarWindowConnection[] = []
  await fixture(async ({ daemon }) => {
    const open = daemon.application.app.openRadar!
    const first = open({ browserId: "issuer", tabId: 1, url: "https://example.com/first" })
    await entered.promise
    const second = open({ subscription: { feedUrl: "https://example.com/rss" } })
    const results = Promise.allSettled([first, second])
    try {
      await Promise.resolve()
      expect(connections).toHaveLength(1)
      release.resolve()
      expect((await results).map(result => result.status)).toEqual([failFirst ? "rejected" : "fulfilled", "fulfilled"])
      expect(connections).toHaveLength(2)
      for (const [index, connection] of connections.entries()) {
        const response = await fetch(`${connection.backend}/api/rpc`, {
          method: "POST",
          headers: { "Origin": "mygo://localhost", "Authorization": `Bearer ${connection.token}`, "Content-Type": "application/json", "X-NewsNext-Client": "web" },
          body: JSON.stringify({ method: "app.state" }),
        })
        expect(response.status).toBe(index === 0 ? 403 : 200)
      }
    } finally {
      release.resolve()
      await results
    }
  }, { desktopToken: "main-session", onOpenRadar: async (connection) => {
    connections.push(connection)
    if (connections.length === 1) {
      entered.resolve()
      await release.promise
      if (failFirst) throw new Error("First host call failed")
    }
  } })
})

it("reuses the native Radar window for an RSS deeplink without inspecting a browser tab", async () => {
  const connections: RadarWindowConnection[] = []
  await fixture(async ({ daemon }) => {
    const post = (path: string, token: string, body: unknown) => fetch(`${daemon.web.url}${path}`, {
      method: "POST",
      headers: { "Origin": "mygo://localhost", "Authorization": `Bearer ${token}`, "Content-Type": "application/json", "X-NewsNext-Client": "web" },
      body: JSON.stringify(body),
    })
    const url = "https://rsshub.app/dedao/knowledge?limit=20&key=one"
    const href = `/?/?add_feed=${encodeURIComponent(url)}`
    expect((await post("/api/radar", "wrong-session", { href })).status).toBe(403)
    expect(connections).toHaveLength(0)
    expect((await post("/api/radar", "main-session", { href })).status).toBe(200)
    expect(connections).toHaveLength(1)
    const connection = connections[0]!
    expect(Object.keys(connection).sort()).toEqual(["backend", "token"])
    expect(connection.token).not.toBe("main-session")
    const response = await post("/api/rpc", connection.token, { method: "app.radar", params: { subscription: { feedUrl: "https://other.com/rss" }, browserId: "other", tabId: 99 } })
    const result = await response.json()
    expect(response.status, JSON.stringify(result)).toBe(200)
    expect(result).toMatchObject({ result: [{ kind: "rss", feedId: "rss:feed", patch: { params: { url } } }] })
    expect((await post("/api/radar", connection.token, { href })).status).toBe(403)
    expect((await post("/api/radar", "main-session", { href: "/?settings=connections" })).status).toBe(400)
    expect((await post("/api/radar", "main-session", { href })).status).toBe(200)
    expect(connections).toHaveLength(2)
    expect((await post("/api/rpc", connection.token, { method: "app.radar", params: {} })).status).toBe(403)
    expect((await post("/api/radar", "main-session", { href: "/?feed=file:///tmp/feed.xml" })).status).toBe(200)
    const invalid = await post("/api/rpc", connections.at(-1)!.token, { method: "app.radar", params: {} })
    expect(await invalid.json()).toMatchObject({ error: { message: "The RSS feed URL must use HTTP or HTTPS." } })
  }, { desktopToken: "main-session", onOpenRadar: async (connection) => {
    connections.push(connection)
  }, setup: async root => write(join(root, "sources/rss.json"), {
    title: "RSS",
    color: "orange",
    feeds: { feed: { params: { url: { type: "url", title: "Feed URL", default: "https://example.com/rss" } }, capabilities: { network: ["*"] }, loader: { type: "rss", url: "{{ scope.params.url }}" } } },
  }) })
})
