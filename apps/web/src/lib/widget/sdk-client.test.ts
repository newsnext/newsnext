import { afterEach, expect, it, vi } from "bun:test"
import { widgets } from "./sdk-client"

afterEach(() => vi.unstubAllGlobals())

it("reads a missing Widget snapshot and then fresh data through the daemon SDK protocol", async () => {
  const data = { queries: { feed: { items: [] } }, errors: [], refreshedAt: 123 }
  const fetch = vi.fn(async (_path: unknown, init: RequestInit) => {
    const request = JSON.parse(String(init.body)) as Record<string, unknown>
    if (request.version !== 1) return Response.json({ error: { message: "Unsupported SDK protocol version" } }, { status: 400 })
    return Response.json({ result: [request.method === "widgets.readSnapshot" ? null : data] })
  })
  vi.stubGlobal("fetch", fetch)
  const input = { widgetId: "clock", cardIds: [], params: {} }
  expect(await widgets.readSnapshot(input)).toBeNull()
  expect(await widgets.data(input, { timeoutMs: 1234 })).toEqual(data)
  expect(fetch.mock.calls.map(([, init]) => JSON.parse(String(init.body)).method)).toEqual(["widgets.readSnapshot", "widgets.data"])
  const request = JSON.parse(String(fetch.mock.calls[1]![1].body))
  expect(request).toMatchObject({ version: 1, timeoutMs: 1234 })
})

it("propagates Widget request failures instead of returning an empty result", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { code: "WIDGET_DATA_FAILED", message: "Data script failed" } }, { status: 400 })))
  await expect(widgets.data({ widgetId: "broken", cardIds: [] })).rejects.toMatchObject({ code: "WIDGET_DATA_FAILED", message: "Data script failed" })
})

it("rejects missing and multiple Widget responses", async () => {
  for (const result of [[], [null, null]]) {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ result })))
    await expect(widgets.readSnapshot({ widgetId: "clock", cardIds: [] })).rejects.toMatchObject({
      code: "SDK_PROTOCOL_ERROR",
      message: `Expected one response, received ${result.length}`,
    })
  }
})

it("checks cancellation and timeout limits before sending Widget requests", async () => {
  const fetch = vi.fn()
  vi.stubGlobal("fetch", fetch)
  const input = { widgetId: "clock", cardIds: [] }
  await expect(widgets.data(input, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: "AbortError" })
  await expect(widgets.readSnapshot(input, { timeoutMs: 0 })).rejects.toThrow(RangeError)
  expect(fetch).not.toHaveBeenCalled()
})
