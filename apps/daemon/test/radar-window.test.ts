import type { RadarWindowConnection } from "@newsnext/application/radar/window"
import { expect, it, vi } from "vitest"
import { browser, fixture } from "./helpers.ts"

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
