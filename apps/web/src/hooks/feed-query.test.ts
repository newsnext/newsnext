import { QueryClient } from "@tanstack/solid-query"
import { describe, expect, it } from "bun:test"
import { createFeedQueryTarget, getFeedQueryKey } from "@/lib/feed/query-target"
import { findFeedSnapshot } from "./feed-query"

describe("Feed query keys", () => {
  it("includes the Feed version in query identity", () => {
    const target = {
      params: { range: "daily" },
      feedId: "github:trending",
      version: 3,
    }

    expect(getFeedQueryKey(target)).toEqual([
      "feed",
      "github:trending",
      3,
      { range: "daily" },
    ])
  })

  it("identifies configured queries only by LiveCard", () => {
    expect(getFeedQueryKey({ cardId: "personal" })).toEqual(["card", "personal"])
    expect(getFeedQueryKey({ cardId: "work" })).toEqual(["card", "work"])
  })
})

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
    queryClient.getQueryCache().build(
      queryClient,
      queryClient.defaultQueryOptions({
        queryKey: getFeedQueryKey({ ...target, version: 2 }),
      }),
    )
    queryClient.setQueryData(getFeedQueryKey(target), { result })

    expect(findFeedSnapshot(queryClient, feed.id, {})).toEqual<typeof result>(result)
    expect(findFeedSnapshot(queryClient, "other:feed", {})).toBeUndefined()
  })

  it("ignores invalid snapshot results that have no Feed snapshot", () => {
    const queryClient = new QueryClient()
    const target = createFeedQueryTarget(feed.id, feed, {})
    queryClient.setQueryData(getFeedQueryKey(target), { result: { items: [] } })

    expect(findFeedSnapshot(queryClient, feed.id, {})).toBeUndefined()
  })

  it("matches the submitted draft even when the daemon normalizes its parameters", () => {
    const queryClient = new QueryClient()
    const params = { page: "02" }
    const result = { items: [], feed }
    const target = createFeedQueryTarget(feed.id, feed, params)
    queryClient.setQueryData(getFeedQueryKey(target), { result, params: { page: 2 } })

    expect(findFeedSnapshot(queryClient, feed.id, params)).toEqual<typeof result>(result)
    expect(findFeedSnapshot(queryClient, feed.id, { page: 2 })).toBeUndefined()
  })
})
