import type { ClientRequest } from "@newsnext/application/transport"
import { expect, it } from "vitest"
import { fixture } from "./helpers.ts"

it("shares application results and access restrictions between HTTP and direct desktop calls", async () => {
  await fixture(async ({ daemon }) => {
    const context = { origin: daemon.web.url, signal: new AbortController().signal }
    for (const input of [
      { type: "call", method: "app.state" },
      { type: "call", method: "app.action", params: { name: "daemon.getStatus", input: {} } },
      { type: "insight", input: { version: 1, method: "actions.list" } },
    ] satisfies ClientRequest[]) {
      const direct = await daemon.client.request(input, context)
      const path = input.type === "call" ? "rpc" : "insight"
      const response = await fetch(`${daemon.web.url}/api/${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web" }, body: JSON.stringify(input.type === "call" ? { method: input.method, params: input.params } : input.input) })
      expect(response.status).toBe(200)
      expect((await response.json() as { result: unknown }).result).toEqual(JSON.parse(JSON.stringify(direct)))
    }
    await expect(daemon.client.request({ type: "call", method: "stop" }, context)).rejects.toThrow("Method unavailable")
    await expect(daemon.client.request({ type: "call", method: "app.radar" }, context)).rejects.toThrow("Radar requires a discovery session")
    await expect(daemon.client.request({ type: "insight", input: { method: "javascript.eval" } }, context)).rejects.toThrow("not permitted")
    await expect(daemon.client.request({ type: "insight", input: { method: "actions.execute", name: "board.create" } }, context)).rejects.toThrow("query Actions")
  })
})
