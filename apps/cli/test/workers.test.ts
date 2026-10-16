import { expect, it } from "vitest"
import { rpcCall } from "../src/ipc.ts"
import { applyWorkspacePatch, validateWorkspace } from "../src/workspace.ts"
import { browser, fixture, workspace } from "./helpers.ts"

it("browser registrations cannot seed or mutate daemon Workspace and only execute environment operations", async () => {
  await fixture(async ({ endpoint, daemon }) => {
    const before = daemon.application.workers.snapshot()
    const one = await browser(endpoint, "one", workspace(), async (method, raw) => {
      expect(method).toBe("execute")
      return (raw as { request: { input: unknown } }).request.input
    })
    try {
      expect(one.ready.type).toBe("ready")
      expect(one.ready.localSources).toStrictEqual({})
      expect(daemon.application.workers.snapshot()).toStrictEqual(before)
      const duplicate = await browser(endpoint, "one", workspace())
      expect(duplicate.ready.code).toBe("WORKER_ALREADY_CONNECTED")
      duplicate.peer.destroy()
      await expect(one.peer.call("workspaceCommit", {})).rejects.toThrow(/not allowed/)
      await expect(one.peer.call("javascript.eval", { script: "return 1" })).rejects.toThrow(/not allowed/)
      const execution = await daemon.application.workers.execute({ type: "action.execute", id: "fetch", name: "worker.fetch", input: { url: "https://example.com" } }, "one")
      expect(execution.result).toStrictEqual({ ok: true, data: { url: "https://example.com" } })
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
  expect(() => validateWorkspace(invalid)).toThrow(/Boards/)
  const current = validateWorkspace(workspace())
  current.revision = 1
  expect(() => applyWorkspacePatch(current, { expectedRevision: 1, updatedAt: 2, boardOrder: ["board"], boards: {}, liveCards: { extra: current.liveCards.a! }, liveWidgets: {}, settings: "" })).toThrow(/invalid entity/)
})
it("closing a Worker retires outstanding calls and rejects late replies", async () => {
  await fixture(async ({ endpoint, daemon }) => {
    const one = await browser(endpoint, "one", workspace(), async () => new Promise(() => {}))
    const call = daemon.application.workers.execute({ type: "action.execute", id: "fetch", name: "worker.fetch", input: {} }, "one", { timeoutMs: 2000 })
    one.peer.destroy()
    await expect(call).rejects.toThrow(/closed|disconnected/)
  }, { readonly: true })
})
