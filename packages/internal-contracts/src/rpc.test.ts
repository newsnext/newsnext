import { createClientWithTransport } from "@newsnext/sdk/runtime"
import * as Value from "typebox/value"
import { describe, expect, it } from "bun:test"
import { rpcInputSchemas } from "./rpc"

describe("sdk wire inputs", () => {
  it("accepts requests produced by the public client without coercion", async () => {
    const methods: string[] = []
    const client = createClientWithTransport(async function* (request) {
      const { method, ...input } = request as { method: keyof typeof rpcInputSchemas }
      const schema = rpcInputSchemas[method]
      expect(schema, method).toBeDefined()
      expect(Value.Errors(schema, input), method).toEqual([])
      methods.push(method)
      yield {}
    })
    await client.status()
    await client.history.search({ keyword: "news", from: "2026-11-01", to: "2026-11-14", cardIds: ["card"], deduplicateBy: "url" })
    await client.history.datasetPage({ limit: 25, cursor: "cursor" })
    await client.history.observations({ datasetId: "dataset", from: 0, to: 100 })
    await client.history.get("dataset", 100)
    await client.history.compare({ datasetId: "dataset", before: 0, after: 100 })
    await client.widgets.data({ widgetId: "widget", params: { count: 2 }, trigger: "visible" })
    await client.widgets.readSnapshot({ widgetId: "widget", cardIds: [] })
    await client.cache.putMany({ namespace: "test", entries: [{ key: "key", value: { count: 1 } }], ttlMs: 100 })
    await client.actions.list({ origin: "plugin", prefix: "example." })
    await client.actions.execute("test", { count: 1 })
    await client.actions.execute("example.echo")
    await client.actions.execute("board.list")
    expect(methods).toContain("history.search")
  })
})
