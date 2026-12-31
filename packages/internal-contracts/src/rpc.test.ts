import { actionContracts } from "@newsnext/sdk/actions"
import { createClientWithTransport } from "@newsnext/sdk/runtime"
import * as Value from "typebox/value"
import { describe, expect, it } from "bun:test"
import type { RPCMethod } from "./rpc"
import { cardSocketInputSchema, rpcInputSchemas } from "./rpc"
import { MAX_CARD_ID_LENGTH, MAX_CARD_IDS } from "./web-limits"

describe("sdk wire inputs", () => {
  it("enforces the complete Action inputs at the card socket boundary", () => {
    const [, read, summaries, single] = cardSocketInputSchema.anyOf
    expect(read.properties.params).toBe(rpcInputSchemas["app.readItems"])
    for (const name of ["liveCard.readSnapshot", "liveCard.load"] as const) {
      const params = actionContracts[name].params
      const cardId = { ...params.properties.cardId, maxLength: MAX_CARD_ID_LENGTH }
      expect(single.properties.params).toEqual({ ...params, properties: { cardId } })
    }
    const params = actionContracts["liveCard.readSummaries"].params
    const ids = params.properties.cardIds
    const cardIds = { ...ids, maxItems: MAX_CARD_IDS, items: { ...ids.items, maxLength: MAX_CARD_ID_LENGTH } }
    expect(summaries.properties.params).toEqual({ ...params, properties: { cardIds } })
  })

  it("keeps per-call options and cache callbacks out of RPC inputs", async () => {
    const options = { timeoutMs: 1500, signal: new AbortController().signal }
    const requests: object[] = []
    const client = createClientWithTransport(async function* (request, callOptions) {
      expect(callOptions).toEqual(options)
      requests.push(request)
      yield { entries: { a: { value: 1 } } }
    })
    await client.status({}, options)
    await client.help({ path: "feed.debug", schema: true }, options)
    await client.history.get({ datasetId: "demo", observedAt: new Date(100) }, options)
    const values = await client.cache.getOrComputeMany<number>({
      namespace: "demo",
      keys: ["a", "b", "b"],
      ttlMs: 500,
      compute: async (keys) => {
        expect(keys).toEqual(["b"])
        return { b: 2 }
      },
    }, options)
    expect(values).toEqual({ a: 1, b: 2 })
    expect(requests).toEqual([
      { method: "status" },
      { method: "help", path: "feed.debug", schema: true },
      { method: "history.query", type: "get", datasetId: "demo", observedAt: 100 },
      { method: "cache.getMany", namespace: "demo", keys: ["a", "b"] },
      { method: "cache.putMany", namespace: "demo", entries: [{ key: "b", value: 2 }], ttlMs: 500 },
    ])
  })

  it("accepts requests produced by the public client without coercion", async () => {
    const methods: string[] = []
    const client = createClientWithTransport(async function* (request) {
      const { method, ...input } = request as { method: RPCMethod }
      const schema = Object.hasOwn(actionContracts, method)
        ? actionContracts[method as keyof typeof actionContracts].params
        : rpcInputSchemas[method as keyof typeof rpcInputSchemas]
      expect(schema, method).toBeDefined()
      expect(Value.Errors(schema, input), method).toEqual([])
      methods.push(method)
      yield {}
    })
    await client.status()
    await client.history.search({ keyword: "news", from: "2026-11-01", to: "2026-11-14", cardIds: ["card"], deduplicateBy: "url" })
    await client.history.collected({ from: new Date(0), to: "2026-11-15", boardIds: ["tech"] })
    await client.history.changes({ from: 0, to: new Date(1), cardIds: ["card"], limit: 3 })
    await client.history.datasetPage({ limit: 25, cursor: "cursor" })
    await client.history.observations({ datasetId: "dataset", from: 0, to: 100 })
    await client.history.get({ datasetId: "dataset", observedAt: 100 })
    await client.history.compare({ datasetId: "dataset", before: 0, after: 100 })
    await client.widget.load({ widgetId: "widget", params: { count: 2 }, trigger: "visible" })
    await client.widget.readSnapshot({ widgetId: "widget", cardIds: [] })
    await client.cache.putMany({ namespace: "test", entries: [{ key: "key", value: { count: 1 } }], ttlMs: 100 })
    await client.help({ path: "board" })
    await client.board.list()
    await client.liveCard.list({ boardId: "reading" })
    await client.liveWidget.configure({ liveWidgetId: "widget", metadata: null })
    expect(methods).toContain("history.search")
    expect(methods).toContain("history.collected")
    expect(methods).toContain("history.changes")
  })
})
