import type { LiveCard, LiveCardReadResult, LiveCardSummary } from "@newsnext/sdk/models"
import { QueryClient, QueryObserver } from "@tanstack/solid-query"
import { afterEach, describe, expect, it, vi } from "bun:test"
import { getFeedQueryOptions } from "@/hooks/feed-query"
import { feedCatalogQueryFilter } from "./catalog-queries"
import { createLiveCardPresentationSelector, getLiveCardInputKey, shareLiveCardResult } from "./live-card-presentation"
import { applyLiveCardResult, setLiveCardResult } from "./live-card-results"
import { applyLiveCardSummary, getLiveCardSummariesQueryOptions } from "./live-card-summaries"

const { readSummaries, readSnapshot, load } = vi.hoisted(() => ({ readSummaries: vi.fn(), readSnapshot: vi.fn(), load: vi.fn() }))
vi.mock("@/lib/actions", () => ({ actions: { liveCard: { readSummaries, readSnapshot, load } } }))

const a: LiveCard = { cardId: "a", feedId: "test:feed", historyScopeId: "daemon", source: { title: "Test", color: "blue" }, patch: {}, createdAt: 1 }
const b: LiveCard = { ...a, cardId: "b", feedId: "other:feed" }

function state(card: LiveCard, loadedAt: number, title = "Loaded", available = true, revision = loadedAt): LiveCardReadResult {
  return {
    cardId: card.cardId,
    inputKey: getLiveCardInputKey(card),
    revision,
    metadata: { title: [title] },
    definitionStatus: available ? "available" : "missing",
    feed: { id: card.feedId, version: 1, source: card.source },
    content: { params: card.patch.params ?? {}, fetchedAt: loadedAt, feedVersion: 1, items: [{ title: [`Item ${loadedAt}`], url: "https://example.com/item" }] },
  }
}
function summary(card: LiveCard, loadedAt: number, title = "Loaded", available = true, revision = loadedAt): LiveCardSummary {
  const { content: _content, ...view } = state(card, loadedAt, title, available, revision)
  return view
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

describe("liveCard summaries", () => {
  it("merges only current inputs and revisions without creating full queries", () => {
    const cache = client()
    const key = getLiveCardSummariesQueryOptions([a, b], cache).queryKey
    cache.setQueryData(key, [summary(a, 100), summary(b, 100)])
    const latest = summary(a, 300, "Updated")
    applyLiveCardSummary(cache, a, latest)
    const updates = cache.getQueryState(key)?.dataUpdateCount
    applyLiveCardSummary(cache, a, latest)
    applyLiveCardSummary(cache, a, summary(a, 200))
    applyLiveCardSummary(cache, a, { ...summary(a, 400), inputKey: "bad JSON" })
    applyLiveCardSummary(cache, a, summary({ ...a, patch: { params: { user: "different" } } }, 500))
    expect(cache.getQueryData(key)).toEqual([latest, summary(b, 100)])
    expect(cache.getQueryState(key)?.dataUpdateCount).toBe(updates)
    expect(cache.getQueryCache().getAll().map(query => query.queryKey)).toEqual([key])
    expect(readSummaries).not.toHaveBeenCalled()
  })

  it("marks offscreen content stale and reads the newer snapshot when re-enabled", async () => {
    const cache = client()
    const key = getLiveCardSummariesQueryOptions([a], cache).queryKey
    cache.setQueryData(key, [summary(a, 100)])
    const options = getFeedQueryOptions({ cardId: a.cardId }, cache)
    const saved = setLiveCardResult(cache, a.cardId, state(a, 100))
    const observer = new QueryObserver(cache, { ...options, enabled: false })
    const stop = observer.subscribe(() => {})
    try {
      applyLiveCardSummary(cache, a, summary(a, 200, "New"))
      expect(cache.getQueryData(key)).toEqual([summary(a, 200, "New")])
      expect(cache.getQueryState(options.queryKey)?.isInvalidated).toBe(true)
      expect(observer.getCurrentResult().data).toBe(saved)
      expect(readSnapshot).not.toHaveBeenCalled()
      expect(load).not.toHaveBeenCalled()

      readSnapshot.mockResolvedValue(state(a, 300))
      load.mockResolvedValue(state(a, 400))
      observer.setOptions({ ...options, enabled: true })
      await vi.waitFor(() => expect(observer.getCurrentResult().data).toEqual(state(a, 400)))
      expect(readSnapshot).toHaveBeenCalledOnce()
      expect(load).toHaveBeenCalledOnce()
      expect(cache.getQueryState(options.queryKey)?.isInvalidated).toBe(false)
    } finally {
      stop()
    }
  })

  it("refreshes a newly active cached card once when a summary beats its watch update", async () => {
    const cache = client()
    const key = getLiveCardSummariesQueryOptions([a], cache).queryKey
    cache.setQueryData(key, [summary(a, 100)])
    setLiveCardResult(cache, a.cardId, state(a, 100))
    const observer = new QueryObserver(cache, getFeedQueryOptions({ cardId: a.cardId }, cache))
    const stop = observer.subscribe(() => {})
    try {
      expect(observer.getCurrentResult().fetchStatus).toBe("idle")
      readSnapshot.mockResolvedValue(state(a, 200))
      load.mockResolvedValue(state(a, 300))
      applyLiveCardSummary(cache, a, summary(a, 200))
      applyLiveCardSummary(cache, a, summary(a, 200))
      await vi.waitFor(() => expect(observer.getCurrentResult().data).toEqual(state(a, 300)))
      applyLiveCardSummary(cache, a, summary(a, 250))
      expect(cache.getQueryData(key)).toEqual([summary(a, 300)])
      expect(readSnapshot).toHaveBeenCalledOnce()
      expect(load).toHaveBeenCalledOnce()
    } finally {
      stop()
    }
  })

  it.each([150, 300])("recovers only if the pending refresh predates a racing summary (refresh %i)", async (revision) => {
    const cache = client()
    const key = getLiveCardSummariesQueryOptions([a], cache).queryKey
    cache.setQueryData(key, [summary(a, 100)])
    const refresh = Promise.withResolvers<LiveCardReadResult>()
    readSnapshot.mockResolvedValueOnce(state(a, 100)).mockResolvedValueOnce(state(a, 350))
    load.mockReturnValueOnce(refresh.promise).mockResolvedValueOnce(state(a, 400))
    const observer = new QueryObserver(cache, getFeedQueryOptions({ cardId: a.cardId }, cache))
    const stop = observer.subscribe(() => {})
    try {
      await vi.waitFor(() => expect(load).toHaveBeenCalledOnce())
      const signal = load.mock.calls[0]![1].signal as AbortSignal
      applyLiveCardSummary(cache, a, summary(a, 200))
      applyLiveCardSummary(cache, a, summary(a, 200))
      expect(signal.aborted).toBe(false)
      expect(readSnapshot).toHaveBeenCalledOnce()
      refresh.resolve(state(a, revision))
      const behind = revision < 200
      await vi.waitFor(() => expect(observer.getCurrentResult().data).toEqual(state(a, behind ? 400 : revision)))
      expect(readSnapshot).toHaveBeenCalledTimes(behind ? 2 : 1)
      expect(load).toHaveBeenCalledTimes(behind ? 2 : 1)
    } finally {
      stop()
    }
  })

  it("keeps the snapshot stale without retrying a failed refresh after a newer summary", async () => {
    const cache = client()
    const options = getFeedQueryOptions({ cardId: a.cardId }, cache)
    const refresh = Promise.withResolvers<LiveCardReadResult>()
    readSnapshot.mockResolvedValue(state(a, 100))
    load.mockReturnValue(refresh.promise)
    const observer = new QueryObserver(cache, options)
    const stop = observer.subscribe(() => {})
    try {
      await vi.waitFor(() => expect(load).toHaveBeenCalledOnce())
      applyLiveCardSummary(cache, a, summary(a, 200))
      refresh.reject(new Error("Disconnected"))
      await vi.waitFor(() => expect(observer.getCurrentResult().isError).toBe(true))
      expect(cache.getQueryState(options.queryKey)).toMatchObject({ data: state(a, 100), isInvalidated: true })
      expect(readSnapshot).toHaveBeenCalledOnce()
      expect(load).toHaveBeenCalledOnce()
    } finally {
      stop()
    }
  })

  it("reuses summaries when search closes and reopens", async () => {
    const cache = client()
    const options = getLiveCardSummariesQueryOptions([a, b], cache)
    readSummaries.mockResolvedValue([summary(a, 100), summary(b, 100)])
    await cache.fetchQuery(options)
    const first = new QueryObserver(cache, options)
    first.subscribe(() => {})()
    const second = new QueryObserver(cache, options)
    const stop = second.subscribe(() => {})
    expect(second.getCurrentResult().isPending).toBe(false)
    expect(readSummaries).toHaveBeenCalledOnce()
    stop()
  })

  it("retains displayed summaries across revision changes until presentation or order changes", () => {
    const select = createLiveCardPresentationSelector()
    const initial = [summary(a, 100), summary(b, 100)]
    expect(select(initial)).toBe(initial)
    const next = [summary(a, 200), initial[1]!]
    expect(select(next)).toBe(initial)
    const latest = [next[0]!, summary(b, 300)]
    expect(select(latest)).toBe(initial)
    const renamed = [summary(a, 400, "Updated"), latest[1]!]
    expect(select(renamed)).toBe(renamed)
    const reordered = renamed.toReversed()
    expect(select(reordered)).toBe(reordered)
    const removed = reordered.slice(1)
    expect(select(removed)).toBe(removed)
    const missing = [summary(a, 500, "Updated", false)]
    expect(select(missing)).toBe(missing)
  })

  it("updates only the changed card without a request or rerender for item-only changes", () => {
    const cache = client()
    const key = getLiveCardSummariesQueryOptions([a, b], cache).queryKey
    const initialB = summary(b, 100)
    cache.setQueryData(key, [summary(a, 100), initialB])
    applyLiveCardResult(cache, a, state(a, 200, "Updated"))
    const updated = cache.getQueryData(key)!
    expect(updated[0]!.metadata?.title).toEqual(["Updated"])
    expect(updated[1]).toBe(initialB)
    expect(cache.getQueryData(["card", a.cardId])).toBeUndefined()
    applyLiveCardResult(cache, a, state(a, 300, "Updated"))
    expect(cache.getQueryData(key)![0]!.metadata).toBe(updated[0]!.metadata)
    expect(readSummaries).not.toHaveBeenCalled()
  })

  it("updates content only for cards that already have a full query", () => {
    const cache = client()
    setLiveCardResult(cache, a.cardId, state(a, 100))
    applyLiveCardResult(cache, a, state(a, 200, "Updated"))
    expect(cache.getQueryData<LiveCardReadResult>(["card", a.cardId])?.content?.fetchedAt).toBe(200)
    applyLiveCardResult(cache, b, state(b, 200))
    expect(cache.getQueryData(["card", b.cardId])).toBeUndefined()
  })

  it("merges background data arriving during the first summary read", async () => {
    const cache = client()
    let release!: (value: ReturnType<typeof summary>[]) => void
    readSummaries.mockReturnValue(new Promise((resolve) => {
      release = resolve
    }))
    const pending = cache.fetchQuery(getLiveCardSummariesQueryOptions([a, b], cache))
    const latest = setLiveCardResult(cache, a.cardId, state(a, 200, "Latest"))
    applyLiveCardResult(cache, a, latest)
    release([summary(a, 100), summary(b, 100)])
    expect((await pending)[0]!.metadata?.title).toEqual(["Latest"])
  })

  it("cancels a stale batch and refetches through the shared query after a catalog change", async () => {
    const cache = client()
    const options = getLiveCardSummariesQueryOptions([a, b], cache)
    const delayed = Promise.withResolvers<LiveCardSummary[]>()
    readSummaries.mockReturnValueOnce(delayed.promise)
    const observer = new QueryObserver(cache, options)
    const stop = observer.subscribe(() => {})
    try {
      await vi.waitFor(() => expect(readSummaries).toHaveBeenCalledOnce())
      const filter = feedCatalogQueryFilter([a.feedId], [a, b])
      await cache.cancelQueries(filter)
      readSummaries.mockResolvedValueOnce([summary(a, 100, "Loaded", false, 300), summary(b, 100)])
      await cache.invalidateQueries(filter)
      delayed.resolve([summary(a, 100), summary(b, 100)])
      await vi.waitFor(() => expect(observer.getCurrentResult().data?.[0]!.definitionStatus).toBe("missing"))
      expect(cache.getQueryData(options.queryKey)?.[1]?.cardId).toBe(b.cardId)
      expect(readSummaries).toHaveBeenCalledTimes(2)
      expect(cache.getQueryCache().getAll().map(query => query.queryKey)).toEqual([options.queryKey])
    } finally {
      delayed.resolve([])
      stop()
    }
  })

  it("does not patch a cached result for different parameters", () => {
    const cache = client()
    const other = { ...a, patch: { params: { user: "bob" } } }
    const key = getLiveCardSummariesQueryOptions([other], cache).queryKey
    cache.setQueryData(key, [summary(other, 100)])
    applyLiveCardResult(cache, other, state(a, 300, "Stale Alice"))
    expect(cache.getQueryData(key)![0]!.metadata?.title).toEqual(["Loaded"])
    applyLiveCardResult(cache, other, state(other, 200, "Bob"))
    expect(cache.getQueryData(key)![0]!.metadata?.title).toEqual(["Bob"])
  })

  it("accepts the authoritative presentation without mixing metadata from another revision", () => {
    const merged = shareLiveCardResult(summary(a, 200, "Latest"), summary(a, 100, "Old", false, 300))
    expect(merged.definitionStatus).toBe("missing")
    expect(merged.metadata?.title).toEqual(["Old"])
  })

  it("rejects a delayed full update after a newer summary reports a missing definition", () => {
    const cache = client()
    const key = getLiveCardSummariesQueryOptions([a], cache).queryKey
    cache.setQueryData(key, [summary(a, 100, "Loaded", false, 300)])
    applyLiveCardResult(cache, a, state(a, 200))
    expect(cache.getQueryData(["card", a.cardId])).toBeUndefined()
    expect(cache.getQueryData(key)![0]!.definitionStatus).toBe("missing")
  })
})

it("invalidates only cards and draft Feeds belonging to the changed Source", () => {
  const { predicate } = feedCatalogQueryFilter([a.feedId], [a, b])
  expect(predicate({ queryKey: ["card", a.cardId] })).toBe(true)
  expect(predicate({ queryKey: ["feed", a.feedId, 1, {}] })).toBe(true)
  expect(predicate({ queryKey: ["card", b.cardId] })).toBe(false)
  expect(predicate({ queryKey: ["feed", b.feedId, 1, {}] })).toBe(false)
  expect(predicate({ queryKey: ["feed-definition", a.feedId] })).toBe(true)
  expect(predicate({ queryKey: ["feed-definition", b.feedId] })).toBe(false)
  expect(predicate({ queryKey: ["live-card-summaries"] })).toBe(true)
  expect(predicate({ queryKey: ["radar"] })).toBe(true)
})
