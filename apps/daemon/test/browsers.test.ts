import { assertApplicationDataIntegrity } from "@newsnext/application/application/index"
import { expect, it } from "vitest"
import { rpcCall } from "../src/ipc.ts"
import { browser, fixture, workspace } from "./helpers.ts"

it("browser registrations cannot seed or mutate daemon Workspace and only execute environment operations", async () => {
  await fixture(async ({ endpoint, daemon }) => {
    const before = daemon.application.app.workspace
    const one = await browser(endpoint, "one", async (method, raw) => {
      expect(method).toBe("execute")
      return (raw as { request: { input: unknown } }).request.input
    })
    try {
      expect(one.ready.type).toBe("ready")
      expect(one.ready).not.toHaveProperty("workspace")
      expect(one.ready).not.toHaveProperty("localSources")
      expect(daemon.application.app.workspace).toStrictEqual(before)
      const duplicate = await browser(endpoint, "one")
      expect(duplicate.ready.code).toBe("BROWSER_ALREADY_CONNECTED")
      duplicate.peer.destroy()
      await expect(one.peer.call("workspaceCommit", {})).rejects.toThrow(/not allowed/)
      await expect(one.peer.call("javascript.eval", { script: "return 1" })).rejects.toThrow(/not allowed/)
      const execution = await daemon.application.browsers.execute({ name: "browser.fetch", input: { url: "https://example.com" } }, "one")
      expect(execution).toStrictEqual({ url: "https://example.com" })
      const boards = await rpcCall(endpoint, "app.action", { name: "board.list", input: {} }) as { id: string }[]
      expect(boards.map(board => board.id)).toStrictEqual(before.boardOrder)
    } finally {
      one.peer.destroy()
    }
  }, { readonly: true })
})
it("workspace validation rejects dangling entities and inherited map keys", () => {
  const invalid = workspace()
  invalid.boardOrder = ["constructor"]
  expect(() => assertApplicationDataIntegrity(invalid)).toThrow(/Boards/)
  const dangling = workspace()
  dangling.boards.board!.nowLayer.liveCards.push("missing")
  expect(() => assertApplicationDataIntegrity(dangling)).toThrow(/exactly one Board/)
})
it("closing a browser connection retires outstanding calls and rejects late replies", async () => {
  await fixture(async ({ endpoint, daemon }) => {
    const one = await browser(endpoint, "one", async () => new Promise(() => {}))
    const call = daemon.application.browsers.execute({ name: "browser.fetch", input: {} }, "one", { timeoutMs: 2000 })
    one.peer.destroy()
    await expect(call).rejects.toThrow(/closed|disconnected/)
  }, { readonly: true })
})
