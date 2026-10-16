import { afterEach, expect, it, vi } from "vitest"
import { createDaemonClient } from "./sdk"

afterEach(() => vi.unstubAllGlobals())

it("reads a missing Widget snapshot and then fresh data through the daemon SDK protocol", async () => {
  const data = { queries: { feed: { items: [] } }, errors: [], refreshedAt: 123 }
  const fetch = vi.fn(async (_path: unknown, init: RequestInit) => {
    const request = JSON.parse(String(init.body)) as Record<string, unknown>
    if (request.version !== 1) return Response.json({ error: { message: "Unsupported SDK protocol version" } }, { status: 400 })
    return Response.json({ result: [request.method === "liveWidgets.readSnapshot" ? null : data] })
  })
  vi.stubGlobal("fetch", fetch)
  const client = createDaemonClient()
  const input = { insightId: "clock", cardIds: [], params: {} }
  expect(await client.liveWidgets.readSnapshot(input)).toBeNull()
  expect(await client.liveWidgets.data(input, { timeoutMs: 1234 })).toEqual(data)
  expect(fetch.mock.calls.map(([, init]) => JSON.parse(String(init.body)).method)).toEqual(["liveWidgets.readSnapshot", "liveWidgets.data"])
  const request = JSON.parse(String(fetch.mock.calls[1]![1].body))
  expect(request).toMatchObject({ version: 1, timeoutMs: 1234 })
})

it("propagates Widget request failures instead of returning an empty result", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { code: "INSIGHT_DATA_FAILED", message: "Data script failed" } }, { status: 400 })))
  await expect(createDaemonClient().liveWidgets.data({ insightId: "broken", cardIds: [] })).rejects.toMatchObject({ code: "INSIGHT_DATA_FAILED", message: "Data script failed" })
})
