import type { WidgetDataResult } from "@newsnext/sdk/runtime"
import { QueryClient, QueryObserver } from "@tanstack/solid-query"
import { afterAll, afterEach, describe, expect, it, vi } from "bun:test"
import { getWidgetDataQueryOptions, widgetInputKey } from "./use-live-widget-data"

const { load, readSnapshot } = vi.hoisted(() => {
  // Enable QueryObserver's browser timers in this Node test environment.
  vi.stubGlobal("window", {})
  return { load: vi.fn(), readSnapshot: vi.fn(async (): Promise<WidgetDataResult | null> => null) }
})
vi.mock("@/lib/actions", () => ({ actions: { widget: { load, readSnapshot } } }))
const input = { widgetId: "gold", cardIds: [], params: {}, dataRevision: "1" }
const snapshot = { data: { gold: { latest: 862 } }, refreshed: false, refreshedAt: 1000 }

afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

afterAll(() => vi.unstubAllGlobals())

describe("widget visibility refresh", () => {
  it("matches daemon notification keys for normalized parameters and unordered card IDs", () => {
    const params = { 2: ["a", "b"], ok: true, 10: "中文😀", n: 1e-6 }
    const scope = { cardIds: ["b", "a", "a"], params }
    expect(widgetInputKey(scope)).toBe("ca56bc64511a4a94")
    expect(widgetInputKey({ ...scope, browserConnectionId: "work" })).toBe("e807c45205df790d")
  })

  it("separates browser-specific data, snapshots and notifications", () => {
    const client = new QueryClient()
    const work = { ...input, browserConnectionId: "work" }
    const personal = { ...input, browserConnectionId: "personal" }
    const a = getWidgetDataQueryOptions(work, client)
    const b = getWidgetDataQueryOptions(personal, client)
    expect(a.queryKey).not.toEqual(b.queryKey)
    expect(a.snapshotKey).not.toEqual(b.snapshotKey)
    expect(widgetInputKey(work)).not.toEqual(widgetInputKey(personal))
    expect(widgetInputKey(work)).not.toEqual(widgetInputKey(input))
  })

  it("shares results across equivalent scope order without changing the input", () => {
    const client = new QueryClient()
    const cardIds = ["b", "a"]
    expect(getWidgetDataQueryOptions({ ...input, cardIds }, client).queryKey)
      .toEqual(getWidgetDataQueryOptions({ ...input, cardIds: ["a", "b"] }, client).queryKey)
    expect(cardIds).toEqual(["b", "a"])
  })

  it("reuses fresh data on visibility changes and retains data during stale refreshes", async () => {
    vi.useFakeTimers()
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
    const options = getWidgetDataQueryOptions(input, client)
    const observer = new QueryObserver(client, { ...options, enabled: false })
    const unsubscribe = observer.subscribe(() => {})
    try {
      load.mockResolvedValue(snapshot)
      expect(load).not.toHaveBeenCalled()
      observer.setOptions({ ...options, enabled: true })
      await vi.advanceTimersByTimeAsync(0)
      expect(load).toHaveBeenCalledTimes(1)
      expect(observer.getCurrentResult().data).toEqual(snapshot)
      observer.setOptions({ ...options, enabled: false })
      await vi.advanceTimersByTimeAsync(60_000)
      observer.setOptions({ ...options, enabled: true })
      expect(load).toHaveBeenCalledTimes(1)
      observer.setOptions({ ...options, enabled: false })
      await vi.advanceTimersByTimeAsync(10_000)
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

  it("does not extend execution freshness by rereading the same snapshot on remount", async () => {
    vi.useFakeTimers()
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
    readSnapshot.mockResolvedValue(snapshot)
    load.mockResolvedValue(snapshot)
    const mount = () => new QueryObserver(client, getWidgetDataQueryOptions(input, client)).subscribe(() => {})
    let unmount = mount()
    try {
      await vi.advanceTimersByTimeAsync(60_000)
      unmount()
      unmount = mount()
      await vi.advanceTimersByTimeAsync(10_000)
      expect(load).toHaveBeenCalledOnce()
      unmount()
      unmount = mount()
      await vi.advanceTimersByTimeAsync(0)
      expect(readSnapshot).toHaveBeenCalledTimes(3)
      expect(load).toHaveBeenCalledTimes(2)
    } finally {
      unmount()
      client.clear()
    }
  })

  it("keeps a short visible polling deadline through a snapshot-only read", async () => {
    vi.useFakeTimers()
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
    const options = getWidgetDataQueryOptions({ ...input, on: { visible: { interval: "10s" } } }, client)
    load.mockResolvedValue(snapshot)
    const observer = new QueryObserver(client, options)
    const unsubscribe = observer.subscribe(() => {})
    try {
      await vi.advanceTimersByTimeAsync(9000)
      await observer.refetch()
      expect(readSnapshot).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(999)
      expect(load).toHaveBeenCalledOnce()
      await vi.advanceTimersByTimeAsync(1)
      expect(load).toHaveBeenCalledTimes(2)
    } finally {
      unsubscribe()
      client.clear()
    }
  })

  it("polls every five minutes only while visible and in the foreground", async () => {
    vi.useFakeTimers()
    const { focusManager } = await import("@tanstack/solid-query")
    focusManager.setFocused(true)
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
    const options = getWidgetDataQueryOptions(input, client)
    load.mockResolvedValue(snapshot)
    const observer = new QueryObserver(client, options)
    const unsubscribe = observer.subscribe(() => {})
    try {
      await vi.advanceTimersByTimeAsync(0)
      expect(load).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(5 * 60_000 - 1)
      expect(load).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(load).toHaveBeenCalledTimes(2)
      observer.setOptions({ ...options, enabled: false })
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(load).toHaveBeenCalledTimes(2)
      observer.setOptions({ ...options, enabled: true })
      await vi.advanceTimersByTimeAsync(0)
      expect(load).toHaveBeenCalledTimes(3)
      focusManager.setFocused(false)
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(load).toHaveBeenCalledTimes(3)
      expect(readSnapshot).toHaveBeenCalledOnce()
    } finally {
      unsubscribe()
      client.clear()
      focusManager.setFocused(undefined)
    }
  })

  it("retains the previous data and reports a failed refresh without retrying", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
    const options = getWidgetDataQueryOptions(input, client)
    try {
      load.mockResolvedValueOnce(snapshot)
      await client.fetchQuery(options)
      await client.invalidateQueries({ queryKey: options.queryKey })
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
