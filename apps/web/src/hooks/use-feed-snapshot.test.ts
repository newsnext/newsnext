import { QueryClient } from "@tanstack/solid-query"
import { describe, expect, it, vi } from "bun:test"
import {
  createFeedQueryTarget,
  getFeedQueryKey,
} from "@/lib/feed/query-target"
import {
  findFeedSnapshot,
} from "./use-feed-snapshot"

vi.mock("@/lib/feed", () => ({
  loadFeed: vi.fn(),
  FEED_QUERY_REFETCH_INTERVAL_MS: 300_000,
  FEED_QUERY_STALE_TIME_MS: 70_000,
}))

const feed = {
  id: "test:feed",
  version: 3,
  network: [],
  metadata: { title: "Test feed" },
  source: { color: "blue", title: "Test" },
} as const

describe("findFeedSnapshot", () => {
  it("resolves the presentation snapshot for an unavailable Feed", () => {
    const queryClient = new QueryClient()
    const target = createFeedQueryTarget(feed.id, feed, {})
    const result = { items: [], feed }
    queryClient.setQueryData(getFeedQueryKey(target), {
      fetchProtected: true,
      fetchedAt: 100,
      loadedAt: 100,
      params: {},
      result,
    }, { updatedAt: 100 })
    queryClient.getQueryCache().build(
      queryClient,
      queryClient.defaultQueryOptions({
        queryKey: ["source", "pending:feed", 3, {}],
      }),
    )

    expect(findFeedSnapshot(queryClient, feed.id, {})).toEqual<{ data: typeof result, loadedAt: number }>({
      data: result,
      loadedAt: 100,
    })
    expect(findFeedSnapshot(queryClient, "other:feed", {})).toBeUndefined()
  })

  it("ignores invalid snapshot results that have no Feed snapshot", () => {
    const queryClient = new QueryClient()
    const target = createFeedQueryTarget(feed.id, feed, {})
    queryClient.setQueryData(getFeedQueryKey(target), {
      fetchProtected: true,
      fetchedAt: 100,
      loadedAt: 100,
      params: {},
      result: { items: [] },
    }, { updatedAt: 100 })

    expect(findFeedSnapshot(queryClient, feed.id, {})).toBeUndefined()
  })

  it("matches the submitted draft even when the daemon normalizes its parameters", () => {
    const queryClient = new QueryClient()
    const params = { page: "02" }
    const result = { items: [], feed }
    const target = createFeedQueryTarget(feed.id, feed, params)
    queryClient.setQueryData(getFeedQueryKey(target), { result, loadedAt: 100, params: { page: 2 } })

    expect(findFeedSnapshot(queryClient, feed.id, params)?.data).toEqual<typeof result>(result)
    expect(findFeedSnapshot(queryClient, feed.id, { page: 2 })).toBeUndefined()
  })
})
