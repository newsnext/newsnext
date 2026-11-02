import { expect, it } from "vitest"
import { RpcPeer } from "../src/rpc.ts"
import { eventually, fixture } from "./helpers.ts"

it("bounds log snapshots before transport and detaches real-time listeners", async () => {
  await fixture(async ({ endpoint, daemon }) => {
    const logs = daemon.application.logs
    for (let index = 0; index < 510; index++) logs.write("info", "audit", `entry ${index}`)
    expect(logs.list()).toHaveLength(500)
    expect(logs.list(0)).toEqual([])
    expect(logs.list(2).map(entry => entry.message)).toEqual(["entry 508", "entry 509"])
    const peer = await RpcPeer.connect(endpoint)
    const before = logs.listenerCount("entries")
    try {
      for (const limit of [-1, 501, 1.5, "2"]) {
        await expect(peer.call("logsFollow", { limit, follow: true })).rejects.toThrow()
        expect(logs.listenerCount("entries")).toBe(before)
      }
      await expect(peer.call("logsFollow", {})).rejects.toThrow()
      expect(await peer.call("logsFollow", { limit: 2, follow: false })).toEqual({ pid: expect.any(Number), entries: logs.list(2) })
      expect(logs.listenerCount("entries")).toBe(before)
      const notifications: unknown[] = []
      peer.on("notification", (method, params) => {
        if (method === "logsChanged") notifications.push(params)
      })
      expect(await peer.call("logsFollow", { limit: 2, follow: true })).toEqual({ pid: expect.any(Number), entries: logs.list(2) })
      expect(logs.listenerCount("entries")).toBe(before + 1)
      logs.write("warn", "audit", "new entry")
      await eventually(() => notifications.length === 1)
      expect(notifications).toEqual([{ entries: [expect.objectContaining({ message: "new entry", target: "audit", level: "warn" })] }])
    } finally {
      peer.destroy()
    }
    await eventually(() => logs.listenerCount("entries") === before)
  })
})
