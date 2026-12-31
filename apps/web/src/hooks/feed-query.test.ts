import { QueryClient } from "@tanstack/solid-query"
import { describe, expect, it } from "bun:test"
import { getFeedQueryKey } from "@/lib/feed/query-target"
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
      undefined,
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
  metadata: { title: ["Test feed"] },
  source: { color: "blue", title: "Test" },
} as const

const draft = { feedId: feed.id, version: feed.version, params: {} }

describe("findFeedSnapshot", () => {
  it("isolates draft previews by extension", () => {
    const client = new QueryClient()
    const work = { ...draft, browserConnectionId: "work" }
    const result = { feed, kind: "list" as const, items: [] }
    client.setQueryData(getFeedQueryKey(work), { content: result })
    expect(findFeedSnapshot(client, work)).toEqual(result)
    expect(findFeedSnapshot(client, { ...draft, browserConnectionId: "personal" })).toBeUndefined()
    expect(findFeedSnapshot(client, draft)).toBeUndefined()
    client.clear()
  })

  it("resolves the presentation snapshot for an unavailable Feed", () => {
    const queryClient = new QueryClient()
    const result = { kind: "list" as const, items: [], feed }
    queryClient.getQueryCache().build(
      queryClient,
      queryClient.defaultQueryOptions({
        queryKey: getFeedQueryKey({ ...draft, version: 2 }),
      }),
    )
    queryClient.setQueryData(getFeedQueryKey(draft), { content: result })

    expect(findFeedSnapshot(queryClient, draft)).toEqual<typeof result>(result)
    expect(findFeedSnapshot(queryClient, { ...draft, feedId: "other:feed" })).toBeUndefined()
  })

  it("ignores invalid snapshot results that have no Feed snapshot", () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(getFeedQueryKey(draft), { content: { items: [] } })

    expect(findFeedSnapshot(queryClient, draft)).toBeUndefined()
  })

  it("matches the submitted draft even when the daemon normalizes its parameters", () => {
    const queryClient = new QueryClient()
    const params = { page: "02" }
    const result = { kind: "list" as const, items: [], feed }
    const target = { ...draft, params }
    queryClient.setQueryData(getFeedQueryKey(target), { content: result, params: { page: 2 } })

    expect(findFeedSnapshot(queryClient, target)).toEqual<typeof result>(result)
    expect(findFeedSnapshot(queryClient, { ...draft, params: { page: 2 } })).toBeUndefined()
  })
})
