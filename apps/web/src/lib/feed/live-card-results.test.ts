import type { FeedLoadResponse, LiveCardReadResult, StoredLiveCard } from "@newsnext/sdk/models"
import { QueryClient } from "@tanstack/solid-query"
import { afterEach, describe, expect, it, vi } from "bun:test"
import { getFeedQueryOptions } from "@/hooks/feed-query"
import { getLiveCardInputKey, matchesLiveCardResult } from "./live-card-presentation"
import { isLiveCardDefinitionMissing, setLiveCardResult } from "./live-card-results"

const mocks = vi.hoisted(() => ({ load: vi.fn(), readSnapshot: vi.fn(), loadFeed: vi.fn() }))
vi.mock("@/lib/actions", () => ({ actions: { liveCard: mocks } }))
vi.mock("./request", () => ({ loadFeed: mocks.loadFeed }))

const request = { feedId: "test:feed", params: {} }

function response(loadedAt: number): FeedLoadResponse {
  return {
    refreshed: true,
    fetchedAt: loadedAt,
    loadedAt,
    params: { user: "alice" },
    content: {
      feed: {
        id: "test:feed",
        version: 1,
        source: { title: "Test", color: "blue" },
        network: [],
        metadata: {},
        params: { user: { type: "text", title: "User", default: "alice" } },
      },
      metadata: { title: [`Loaded ${loadedAt}`] },
      kind: "list",
      items: [{ position: 1, value: { title: [`Item ${loadedAt}`], url: "https://example.com/item" } }],
    },
  }
}

function readResult(loadedAt: number | null, available = true, revision = loadedAt ?? 100): LiveCardReadResult {
  const load = response(loadedAt ?? 100)
  return {
    id: "card",
    inputKey: getLiveCardInputKey({ ...request, patch: { params: request.params } }),
    revision,
    refreshed: false,
    definitionStatus: available ? "available" : "missing",
    feed: { id: load.content.feed.id, version: load.content.feed.version, source: load.content.feed.source },
    content: loadedAt === null ? null : { params: load.params, feedVersion: 1, kind: load.content.kind, items: load.content.items, fetchedAt: load.fetchedAt },
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept
    reject = fail
  })
  return { promise, resolve, reject }
}

const clients: QueryClient[] = []
function client() {
  const value = new QueryClient()
  clients.push(value)
  return value
}
afterEach(() => {
  clients.splice(0).forEach(value => value.clear())
  vi.resetAllMocks()
})

describe("liveCard result lifecycle", () => {
  it("shows a retained snapshot and loads an unresolved Source instead of treating it as missing", async () => {
    const cache = client()
    const refresh = deferred<LiveCardReadResult>()
    const unresolved: LiveCardReadResult = { ...readResult(100), definitionStatus: "pending" }
    mocks.readSnapshot.mockResolvedValue(unresolved)
    mocks.load.mockReturnValue(refresh.promise)
    const pending = cache.fetchQuery(getFeedQueryOptions({ cardId: "card" }, cache))
    await vi.waitFor(() => expect(mocks.load).toHaveBeenCalledOnce())
    expect(cache.getQueryData(["card", "card"])).toEqual(unresolved)
    expect(isLiveCardDefinitionMissing(unresolved)).toBe(false)
    refresh.resolve(readResult(200))
    expect(await pending).toEqual(readResult(200))
  })

  it("starts the first load for an unresolved Source without a saved snapshot", async () => {
    const cache = client()
    mocks.readSnapshot.mockResolvedValue({ ...readResult(null), definitionStatus: "pending" })
    mocks.load.mockResolvedValue(readResult(200))
    expect(await cache.fetchQuery(getFeedQueryOptions({ cardId: "card" }, cache))).toEqual(readResult(200))
    expect(mocks.load).toHaveBeenCalledOnce()
  })

  it("displays the snapshot while refreshing and retains it after a refresh failure", async () => {
    const cache = client()
    const refresh = deferred<LiveCardReadResult>()
    mocks.readSnapshot.mockResolvedValue(readResult(100))
    mocks.load.mockReturnValue(refresh.promise)
    const pending = cache.fetchQuery(getFeedQueryOptions({ cardId: "card" }, cache))
    const failed = expect(pending).rejects.toThrow("Offline")
    await vi.waitFor(() => expect(cache.getQueryData(["card", "card"])).toEqual(readResult(100)))
    expect(cache.getQueryState(["card", "card"])?.fetchStatus).toBe("fetching")
    refresh.reject(new Error("Offline"))
    await failed
    expect(cache.getQueryState(["card", "card"])?.status).toBe("error")
    expect(cache.getQueryData(["card", "card"])).toEqual(readResult(100))
    expect(cache.getQueryCache().getAll().map(query => query.queryKey)).toEqual([["card", "card"]])
  })

  it("does not overwrite a background update with a late snapshot or refresh", async () => {
    const cache = client()
    const snapshot = deferred<LiveCardReadResult>()
    mocks.readSnapshot.mockReturnValue(snapshot.promise)
    mocks.load.mockResolvedValue(readResult(200))
    const pending = cache.fetchQuery(getFeedQueryOptions({ cardId: "card" }, cache))
    setLiveCardResult(cache, readResult(300))
    snapshot.resolve(readResult(100))
    expect(await pending).toEqual(readResult(300))
    expect(cache.getQueryData(["card", "card"])).toEqual(readResult(300))
  })

  it("cancels hydration without starting a Feed load or installing its late snapshot", async () => {
    const cache = client()
    const snapshot = deferred<LiveCardReadResult>()
    mocks.readSnapshot.mockReturnValue(snapshot.promise)
    const pending = cache.fetchQuery(getFeedQueryOptions({ cardId: "card" }, cache))
    const cancelled = expect(pending).rejects.toThrow()
    await vi.waitFor(() => expect(mocks.readSnapshot).toHaveBeenCalledOnce())
    await cache.cancelQueries({ queryKey: ["card", "card"] })
    snapshot.resolve(readResult(100))
    await cancelled
    await vi.waitFor(() => expect(mocks.readSnapshot).toHaveBeenCalledOnce())
    expect(cache.getQueryData(["card", "card"])).toBeUndefined()
    expect(mocks.load).not.toHaveBeenCalled()
  })

  it("recovers through a live load when the snapshot read fails", async () => {
    const cache = client()
    mocks.readSnapshot.mockRejectedValue(new Error("Snapshot unavailable"))
    mocks.load.mockResolvedValue(readResult(200))
    expect(await cache.fetchQuery(getFeedQueryOptions({ cardId: "card" }, cache))).toEqual(readResult(200))
  })

  it("keeps hydrated content when a parameter or browser change cancels the refresh", async () => {
    const cache = client()
    const refresh = deferred<LiveCardReadResult>()
    mocks.readSnapshot.mockResolvedValue(readResult(100))
    mocks.load.mockReturnValue(refresh.promise)
    const pending = cache.fetchQuery(getFeedQueryOptions({ cardId: "card" }, cache))
    const cancelled = expect(pending).resolves.toEqual(readResult(100))
    await vi.waitFor(() => expect(cache.getQueryData(["card", "card"])).toEqual(readResult(100)))
    await cache.cancelQueries({ queryKey: ["card", "card"] })
    refresh.resolve(readResult(200))
    await cancelled
    expect(cache.getQueryData(["card", "card"])).toEqual(readResult(100))
    expect(cache.getQueryState(["card", "card"])?.status).toBe("success")
  })

  it("shares concurrent card loads and keeps draft Feed loads independent", async () => {
    const cache = client()
    mocks.readSnapshot.mockResolvedValue(readResult(null))
    mocks.load.mockResolvedValue(readResult(200))
    await Promise.all([
      cache.fetchQuery(getFeedQueryOptions({ cardId: "card" }, cache)),
      cache.fetchQuery(getFeedQueryOptions({ cardId: "card" }, cache)),
    ])
    expect(mocks.readSnapshot).toHaveBeenCalledOnce()
    expect(mocks.load).toHaveBeenCalledOnce()
    mocks.loadFeed.mockResolvedValue(response(300))
    await cache.fetchQuery(getFeedQueryOptions({ feedId: "test:feed", version: 1, params: { user: "alice" } }, cache))
    expect(mocks.loadFeed).toHaveBeenCalledOnce()
    expect(mocks.readSnapshot).toHaveBeenCalledOnce()
  })

  it.each([100, null])("preserves a removed Source's snapshot (%s), pauses polling and resumes after catalog invalidation", async (loadedAt) => {
    const cache = client()
    const options = getFeedQueryOptions({ cardId: "card" }, cache)
    mocks.readSnapshot.mockResolvedValue(readResult(loadedAt, false, 300))
    expect(await cache.fetchQuery(options)).toEqual(readResult(loadedAt, false, 300))
    expect(mocks.load).not.toHaveBeenCalled()
    const query = cache.getQueryCache().find<FeedLoadResponse | LiveCardReadResult>({ queryKey: ["card", "card"] })!
    expect(typeof options.refetchInterval === "function" && options.refetchInterval(query)).toBe(false)
    expect(typeof options.refetchOnWindowFocus === "function" && options.refetchOnWindowFocus(query)).toBe(false)
    expect(typeof options.refetchOnReconnect === "function" && options.refetchOnReconnect(query)).toBe(false)
    mocks.readSnapshot.mockResolvedValue(readResult(100, true, 400))
    mocks.load.mockResolvedValue(readResult(500))
    await cache.invalidateQueries({ queryKey: ["card", "card"], refetchType: "none" })
    expect(await cache.fetchQuery(options)).toEqual(readResult(500))
    expect(mocks.load).toHaveBeenCalledOnce()
  })

  it("preserves a newer background result while applying a missing-definition check", async () => {
    const cache = client()
    setLiveCardResult(cache, readResult(200))
    mocks.readSnapshot.mockResolvedValue(readResult(100, false, 300))
    await cache.invalidateQueries({ queryKey: ["card", "card"], refetchType: "none" })
    expect(await cache.fetchQuery(getFeedQueryOptions({ cardId: "card" }, cache))).toEqual(readResult(100, false, 300))
    setLiveCardResult(cache, readResult(150))
    expect(cache.getQueryData(["card", "card"])).toEqual(readResult(100, false, 300))
    expect(mocks.load).not.toHaveBeenCalled()
  })

  it("handles a Source disappearing during a refresh without erasing its content", async () => {
    const cache = client()
    mocks.readSnapshot.mockResolvedValue(readResult(100))
    mocks.load.mockResolvedValue(readResult(100, false, 300))
    expect(await cache.fetchQuery(getFeedQueryOptions({ cardId: "card" }, cache))).toEqual(readResult(100, false, 300))
    expect(mocks.readSnapshot).toHaveBeenCalledOnce()
  })

  it("does not revive a missing definition when an already running load succeeds later", async () => {
    const cache = client()
    const refresh = deferred<LiveCardReadResult>()
    mocks.readSnapshot.mockResolvedValue(readResult(100))
    mocks.load.mockReturnValue(refresh.promise)
    const pending = cache.fetchQuery(getFeedQueryOptions({ cardId: "card" }, cache))
    await vi.waitFor(() => expect(mocks.load).toHaveBeenCalledOnce())
    setLiveCardResult(cache, readResult(100, false, 300))
    refresh.resolve(readResult(400, false, 400))
    expect(await pending).toEqual(readResult(400, false, 400))
    expect(isLiveCardDefinitionMissing(cache.getQueryData(["card", "card"]))).toBe(true)
  })

  it("does not classify a connection failure as a removed definition", async () => {
    const cache = client()
    mocks.readSnapshot.mockResolvedValue(readResult(100))
    mocks.load.mockRejectedValue(new Error("Connection unavailable"))
    await expect(cache.fetchQuery(getFeedQueryOptions({ cardId: "card" }, cache))).rejects.toThrow("Connection unavailable")
    expect(isLiveCardDefinitionMissing(cache.getQueryData(["card", "card"]))).toBe(false)
    expect(cache.getQueryData(["card", "card"])).toEqual(readResult(100))
  })

  it("keeps visible content while a parameter edit refreshes an incompatible persisted snapshot", async () => {
    const cache = client()
    setLiveCardResult(cache, readResult(100))
    await cache.invalidateQueries({ queryKey: ["card", "card"], refetchType: "none" })
    mocks.readSnapshot.mockResolvedValue(readResult(null, true, 300))
    const refresh = deferred<LiveCardReadResult>()
    mocks.load.mockReturnValue(refresh.promise)
    const pending = cache.fetchQuery(getFeedQueryOptions({ cardId: "card" }, cache))
    const failed = expect(pending).rejects.toThrow("Offline")
    await vi.waitFor(() => expect(cache.getQueryData(["card", "card"])).toEqual(readResult(100)))
    refresh.reject(new Error("Offline"))
    await failed
    expect(cache.getQueryData(["card", "card"])).toEqual(readResult(100))
  })
})

it("matches the saved request independently of the daemon's normalized Feed params", () => {
  const card: StoredLiveCard = { historyScopeId: "daemon", feedId: "test:feed", source: { title: "Test", color: "blue" }, patch: {}, createdAt: 1 }
  const state = readResult(100)
  expect(state.content?.params).toEqual({ user: "alice" })
  expect(matchesLiveCardResult(card, state)).toBe(true)
  expect(matchesLiveCardResult({ ...card, browserConnectionId: "work" }, state)).toBe(false)
  expect(matchesLiveCardResult({ ...card, patch: { params: { user: "alice" } } }, state)).toBe(false)
  expect(matchesLiveCardResult({ ...card, feedId: "other:feed" }, state)).toBe(false)
  expect(matchesLiveCardResult({ ...card, metadata: { title: ["New"] } }, state)).toBe(false)
})
