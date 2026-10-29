import { expect, it } from "vitest"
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
