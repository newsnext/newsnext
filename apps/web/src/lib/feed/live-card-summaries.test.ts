import type { LiveCard, LiveCardReadResult, LiveCardSummary } from "@newsnext/sdk/models"
import { QueryClient, QueryObserver } from "@tanstack/solid-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import { feedCatalogQueryFilter } from "./catalog-queries"
import { setLiveCardResult } from "./live-card-results"
import { getLiveCardSummariesQueryOptions, mergeLiveCardSummary, refreshLiveCardSummaries, updateLiveCardSummary } from "./live-card-summaries"

const readSummaries = vi.hoisted(() => vi.fn())
vi.mock("@/lib/actions", () => ({ actions: { liveCard: { readSummaries } } }))

const a: LiveCard = { cardId: "a", feedId: "test:feed", historyScopeId: "daemon", source: { title: "Test", color: "blue" }, patch: {}, createdAt: 1 }
const b: LiveCard = { ...a, cardId: "b", feedId: "other:feed" }

function state(card: LiveCard, loadedAt: number, title = "Loaded", available = true, checkedAt = loadedAt): LiveCardReadResult {
  const feed = { id: card.feedId, version: 1, source: card.source, capabilities: { network: [], cookies: [] }, metadata: { title: ["Default"] } }
  return {
    checkedAt,
    request: { feedId: card.feedId, params: card.patch.params ?? {} },
    metadata: { title: [title] },
    definition: available ? feed : null,
    snapshot: {
      params: card.patch.params ?? {},
      loadedAt,
      fetchedAt: loadedAt,
      fetchProtected: false,
      result: { feed, metadata: { title: ["Loader"] }, items: [{ title: [`Item ${loadedAt}`], url: "https://example.com/item" }] },
    },
  }
}

function summary(card: LiveCard, loadedAt: number, title = "Loaded", available = true, checkedAt = loadedAt): LiveCardSummary {
  const read = state(card, loadedAt, title, available, checkedAt)
  return { cardId: card.cardId, feed: read.snapshot!.result.feed, definitionAvailable: available, checkedAt, loadedAt, metadata: read.metadata }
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

  it("updates only the changed card without a request or rerender for item-only changes", () => {
    const cache = client()
    const key = getLiveCardSummariesQueryOptions([a, b], cache).queryKey
    const initialB = summary(b, 100)
    cache.setQueryData(key, [summary(a, 100), initialB])
    updateLiveCardSummary(cache, a, setLiveCardResult(cache, a.cardId, state(a, 200, "Updated")))
    const updated = cache.getQueryData(key)!
    expect(updated[0]!.metadata?.title).toEqual(["Updated"])
    expect(updated[1]).toBe(initialB)
    updateLiveCardSummary(cache, a, setLiveCardResult(cache, a.cardId, state(a, 300, "Updated")))
    expect(cache.getQueryData(key)).toBe(updated)
    expect(readSummaries).not.toHaveBeenCalled()
  })

  it("merges background data arriving during the first summary read", async () => {
    const cache = client()
    let release!: (value: ReturnType<typeof summary>[]) => void
    readSummaries.mockReturnValue(new Promise((resolve) => {
      release = resolve
    }))
    const pending = cache.fetchQuery(getLiveCardSummariesQueryOptions([a, b], cache))
    const latest = setLiveCardResult(cache, a.cardId, state(a, 200, "Latest"))
    updateLiveCardSummary(cache, a, latest)
    release([summary(a, 100), summary(b, 100)])
    expect((await pending)[0]!.metadata?.title).toEqual(["Latest"])
  })

  it("fetches only affected cards and patches existing search results", async () => {
    const cache = client()
    const key = getLiveCardSummariesQueryOptions([a, b], cache).queryKey
    const initialB = summary(b, 100)
    cache.setQueryData(key, [summary(a, 100), initialB])
    readSummaries.mockResolvedValue([summary(a, 100, "Loaded", false, 300)])
    await refreshLiveCardSummaries(cache, [a])
    expect(readSummaries).toHaveBeenCalledExactlyOnceWith({ cardIds: [a.cardId] }, { signal: expect.any(AbortSignal) })
    expect(cache.getQueryData(key)![0]!.definitionAvailable).toBe(false)
    expect(cache.getQueryData(key)![1]).toBe(initialB)
    expect((await cache.fetchQuery(getLiveCardSummariesQueryOptions([a, b], cache)))[0]!.definitionAvailable).toBe(false)
    expect(readSummaries).toHaveBeenCalledOnce()
  })

  it("does not lose a targeted definition update while the full initial read is pending", async () => {
    const cache = client()
    let release!: (value: ReturnType<typeof summary>[]) => void
    readSummaries.mockReturnValueOnce(new Promise((resolve) => {
      release = resolve
    }))
    const pending = cache.fetchQuery(getLiveCardSummariesQueryOptions([a, b], cache))
    readSummaries.mockResolvedValueOnce([summary(a, 100, "Loaded", false, 300)])
    await refreshLiveCardSummaries(cache, [a])
    release([summary(a, 100), summary(b, 100)])
    expect((await pending)[0]!.definitionAvailable).toBe(false)
  })

  it("restarts a pending read when every card in that query is affected", async () => {
    const cache = client()
    const options = getLiveCardSummariesQueryOptions([a, b], cache)
    let release!: (value: ReturnType<typeof summary>[]) => void
    readSummaries.mockReturnValueOnce(new Promise((resolve) => {
      release = resolve
    }))
    const pending = cache.fetchQuery(options).catch(() => undefined)
    readSummaries.mockResolvedValueOnce([summary(a, 100, "Loaded", false, 300), summary(b, 100, "Loaded", false, 300)])
    await refreshLiveCardSummaries(cache, [a, b])
    release([summary(a, 100), summary(b, 100)])
    await pending
    expect(cache.getQueryData(options.queryKey)?.map(value => value.definitionAvailable)).toEqual([false, false])
    expect(readSummaries).toHaveBeenCalledTimes(2)
  })

  it("does not patch a cached result for different parameters", () => {
    const cache = client()
    const other = { ...a, patch: { params: { user: "bob" } } }
    const oldKey = getLiveCardSummariesQueryOptions([a], cache).queryKey
    const nextKey = getLiveCardSummariesQueryOptions([other], cache).queryKey
    const old = [summary(a, 100)]
    cache.setQueryData(oldKey, old)
    cache.setQueryData(nextKey, [summary(other, 100)])
    updateLiveCardSummary(cache, other, state(a, 300, "Stale Alice"))
    expect(cache.getQueryData(nextKey)![0]!.metadata?.title).toEqual(["Loaded"])
    updateLiveCardSummary(cache, other, state(other, 200, "Bob"))
    expect(cache.getQueryData(oldKey)).toBe(old)
    expect(cache.getQueryData(nextKey)![0]!.metadata?.title).toEqual(["Bob"])
  })

  it("preserves newer metadata independently of definition availability", () => {
    const merged = mergeLiveCardSummary(summary(a, 200, "Latest"), summary(a, 100, "Old", false, 300))
    expect(merged.definitionAvailable).toBe(false)
    expect(merged.metadata?.title).toEqual(["Latest"])
    expect(merged.loadedAt).toBe(200)
  })

  it("does not request summaries when there is no search cache to update", async () => {
    await refreshLiveCardSummaries(client(), [a])
    expect(readSummaries).not.toHaveBeenCalled()
  })
})

it("invalidates only cards and draft Feeds belonging to the changed Source", () => {
  const { predicate } = feedCatalogQueryFilter([a.feedId], [a, b])
  expect(predicate({ queryKey: ["card", a.cardId] })).toBe(true)
  expect(predicate({ queryKey: ["feed", a.feedId, 1, {}] })).toBe(true)
  expect(predicate({ queryKey: ["card", b.cardId] })).toBe(false)
  expect(predicate({ queryKey: ["feed", b.feedId, 1, {}] })).toBe(false)
  expect(predicate({ queryKey: ["feed-catalog"] })).toBe(true)
  expect(predicate({ queryKey: ["radar"] })).toBe(true)
})
