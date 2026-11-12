import type { FeedLoadResponse, FeedLoadResult } from "@newsnext/sdk/models"
import type { QueryClient } from "@tanstack/solid-query"
import { hashKey } from "@tanstack/solid-query"
import { createFeedQueryTarget, FEED_QUERY_KEY, getFeedQueryKey } from "@/lib/feed/query-target"

interface FeedSnapshotQuery {
  data: FeedLoadResult
  loadedAt: number
}
function getFeedLoadResponse(value: unknown): Partial<FeedLoadResponse> | undefined {
  if (typeof value !== "object" || value === null)
    return undefined
  return value
}
function readFeedSnapshotQuery(value: unknown, feedId: string): FeedSnapshotQuery | undefined {
  const response = getFeedLoadResponse(value)
  const result = response?.result
  if (!result
    || result.feed?.id !== feedId
    || typeof response.loadedAt !== "number") {
    return undefined
  }
  return {
    data: result,
    loadedAt: response.loadedAt,
  }
}
export function findFeedSnapshot(queryClient: QueryClient, feedId: string, params: Record<string, unknown> | undefined): FeedSnapshotQuery | undefined {
  const queries = queryClient.getQueryCache()
    .findAll({ queryKey: [...FEED_QUERY_KEY, feedId] })
    .filter(query => query.state.data !== undefined)
  for (const query of queries) {
    const snapshot = readFeedSnapshotQuery(query.state.data, feedId)
    if (!snapshot)
      continue
    const target = createFeedQueryTarget(feedId, snapshot.data.feed, params)
    if (query.queryHash === hashKey(getFeedQueryKey(target))) {
      return snapshot
    }
  }
}
