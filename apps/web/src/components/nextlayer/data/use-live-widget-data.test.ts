import { QueryClient, QueryObserver } from "@tanstack/react-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import { getWidgetDataQueryOptions } from "./use-live-widget-data"

const { load } = vi.hoisted(() => ({ load: vi.fn() }))
vi.mock("@/lib/sdk", () => ({ createDaemonClient: () => ({ liveWidgets: { data: load } }) }))
const input = { insightId: "gold", cardIds: [], params: {}, dataRevision: "1" }
const snapshot = { queries: { gold: { latest: 862 } }, errors: [], refreshedAt: 1000 }

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe("widget visibility refresh", () => {
  it("shares results across equivalent scope order without changing the input", () => {
    const cardIds = ["b", "a"]
    expect(getWidgetDataQueryOptions({ ...input, cardIds }).queryKey)
      .toEqual(getWidgetDataQueryOptions({ ...input, cardIds: ["a", "b"] }).queryKey)
    expect(cardIds).toEqual(["b", "a"])
  })

  it("refreshes on becoming visible, retains data during refresh and never polls", async () => {
    vi.useFakeTimers()
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
    const options = getWidgetDataQueryOptions(input)
    const observer = new QueryObserver(client, { ...options, enabled: false })
    const unsubscribe = observer.subscribe(() => {})
    try {
      load.mockResolvedValue(snapshot)
      expect(load).not.toHaveBeenCalled()
      observer.setOptions({ ...options, enabled: true })
      await vi.advanceTimersByTimeAsync(0)
      expect(load).toHaveBeenCalledTimes(1)
      expect(observer.getCurrentResult().data).toEqual(snapshot)
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(load).toHaveBeenCalledTimes(1)
      observer.setOptions({ ...options, enabled: false })
      let resolve!: (value: typeof snapshot) => void
      load.mockImplementationOnce(() => new Promise((r) => {
        resolve = r
      }))
      observer.setOptions({ ...options, enabled: true })
      expect(load).toHaveBeenCalledTimes(2)
      expect(observer.getCurrentResult()).toMatchObject({ isFetching: true, data: snapshot })
      resolve({ ...snapshot, refreshedAt: 2000 })
      await vi.advanceTimersByTimeAsync(0)
      expect(observer.getCurrentResult()).toMatchObject({ isFetching: false, data: { refreshedAt: 2000 } })
    } finally {
      unsubscribe()
      client.clear()
    }
  })

  it("retains the previous data and reports a failed refresh without retrying", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
    const options = getWidgetDataQueryOptions(input)
    try {
      load.mockResolvedValueOnce(snapshot)
      await client.fetchQuery(options)
      const error = new Error("Quote unavailable")
      load.mockRejectedValueOnce(error)
      await expect(client.fetchQuery(options)).rejects.toThrow("Quote unavailable")
      expect(client.getQueryData(options.queryKey)).toEqual(snapshot)
      expect(client.getQueryState(options.queryKey)?.error).toBe(error)
      expect(load).toHaveBeenCalledTimes(2)
    } finally {
      client.clear()
    }
  })
})
