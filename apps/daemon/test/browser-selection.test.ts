import { expect, it, vi } from "vitest"
import { browser, eventually, fixture } from "./helpers.ts"

it("automatically pins the first browser, permits manual switching and falls back on disconnect", async () => {
  await fixture(async ({ endpoint, daemon }) => {
    let release!: () => void
    let entered = false
    let block = true
    const one = await browser(endpoint, "one", async () => {
      entered = true
      if (block) {
        await new Promise<void>((resolve) => {
          release = resolve
        })
      }
      return "one"
    })
    const two = await browser(endpoint, "two", async () => "two")
    const connections = daemon.application.browsers
    try {
      expect(connections.status().selectedBrowserId).toBe("one")
      const lease = connections.capture()
      const pending = connections.execute({ name: "browser.fetch", input: {} }, lease)
      const rejected = expect(pending).rejects.toMatchObject({ code: "BROWSER_CHANGED" })
      await eventually(() => entered)
      await connections.select("two")
      await rejected
      block = false
      release()
      expect(await connections.execute({ name: "browser.fetch", input: {} }, connections.capture())).toBe("two")
      expect(() => connections.assertCurrent(lease)).toThrow(/changed/)
      two.peer.destroy()
      await eventually(() => !connections.clients.has("two"))
      await eventually(() => connections.status().selectedBrowserId === "one")
      expect(await connections.execute({ name: "browser.fetch", input: {} }, connections.capture())).toBe("one")
      one.peer.destroy()
      await eventually(() => !connections.clients.has("one"))
      expect(connections.status()).toMatchObject({ selectedBrowserId: "one", browsers: [expect.objectContaining({ id: "one", connected: false })] })
      await expect(connections.execute({ name: "browser.fetch", input: {} }, connections.capture())).rejects.toMatchObject({ code: "BROWSER_DISCONNECTED" })
      const boards = await daemon.application.app.action("board.list", {})
      expect(Array.isArray(boards)).toBe(true)
    } finally {
      release?.()
      one.peer.destroy()
      two.peer.destroy()
    }
  })
})

it("only requires a browser connection when a browser capability is used", async () => {
  await fixture(async ({ daemon }) => {
    const connections = daemon.application.browsers
    expect(connections.status().selectedBrowserId).toBeNull()
    expect(await daemon.application.app.action("daemon.getStatus", {})).toMatchObject({ ready: true })
    await expect(connections.execute({ name: "browser.fetch", input: {} }, connections.capture())).rejects.toMatchObject({ code: "BROWSER_NOT_SELECTED" })
    await expect(connections.select("missing")).rejects.toMatchObject({ code: "BROWSER_DISCONNECTED" })
  })
})

it("identifies the page's browser independently of the selected connection", async () => {
  await fixture(async ({ endpoint, daemon }) => {
    const request = { origin: "http://localhost:3012", challenge: crypto.randomUUID().replaceAll("-", "") }
    const one = await browser(endpoint, "one", async () => {
      throw new Error("Page unavailable")
    })
    const respond = vi.fn(async () => true)
    const two = await browser(endpoint, "two", respond)
    try {
      const revision = daemon.application.browsers.status().revision
      expect(await daemon.application.app.call("app.identifyBrowser", request)).toBe("two")
      expect(respond).toHaveBeenCalledExactlyOnceWith("execute", { request: { name: "browser.identify", input: request } }, expect.anything())
      expect(daemon.application.browsers.status()).toMatchObject({ selectedBrowserId: "one", revision })
    } finally {
      one.peer.destroy()
      two.peer.destroy()
    }
  })
})

it("never guesses the current browser when no document or multiple connections match", async () => {
  await fixture(async ({ endpoint, daemon }) => {
    let matches = false
    const one = await browser(endpoint, "one", async () => matches)
    const two = await browser(endpoint, "two", async () => matches)
    try {
      const request = { origin: "http://localhost:3012", challenge: crypto.randomUUID().replaceAll("-", "") }
      expect(await daemon.application.browsers.identify(request)).toBeNull()
      matches = true
      expect(await daemon.application.browsers.identify(request)).toBeNull()
      await expect(daemon.application.browsers.identify({ ...request, origin: "https://example.com/path" })).rejects.toMatchObject({ code: "INVALID_PARAMS" })
      await expect(daemon.application.browsers.identify(request, AbortSignal.abort())).rejects.toThrow()
    } finally {
      one.peer.destroy()
      two.peer.destroy()
    }
  })
})

it("keeps the fallback when an old browser reconnects and uses connection order for later fallback", async () => {
  await fixture(async ({ endpoint, daemon }) => {
    const one = await browser(endpoint, "one")
    const two = await browser(endpoint, "two")
    const three = await browser(endpoint, "three")
    let reconnected: Awaited<ReturnType<typeof browser>> | undefined
    const connections = daemon.application.browsers
    try {
      expect(connections.status().selectedBrowserId).toBe("one")
      one.peer.destroy()
      await eventually(() => connections.status().selectedBrowserId === "two")
      reconnected = await browser(endpoint, "one")
      expect(connections.status().selectedBrowserId).toBe("two")
      two.peer.destroy()
      await eventually(() => connections.status().selectedBrowserId === "three")
      expect(connections.status().browsers.filter(browser => browser.connected).map(browser => browser.id).sort()).toEqual(["one", "three"])
    } finally {
      one.peer.destroy()
      two.peer.destroy()
      three.peer.destroy()
      reconnected?.peer.destroy()
    }
  })
})
