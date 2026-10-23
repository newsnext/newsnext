import type { FeedLoadResponse, FeedLoadResult } from "@newsnext/sdk/models"
import type { QueryClient } from "@tanstack/react-query"
import {
  createFeedQueryTarget,
  FEED_QUERY_KEY,
  getFeedQueryHash,
} from "@/hooks/feed-query"

interface FeedSnapshotQuery {
  data: FeedLoadResult
  loadedAt: number
}

function getFeedLoadResponse(
  value: unknown,
): Partial<FeedLoadResponse> | undefined {
  if (typeof value !== "object" || value === null) return undefined
  return value
}

function readFeedSnapshotQuery(
  value: unknown,
  feedId: string,
): FeedSnapshotQuery | undefined {
  const response = getFeedLoadResponse(value)
  const result = response?.result
  if (
    !result
    || result.feed?.id !== feedId
    || typeof response.loadedAt !== "number"
  ) {
    return undefined
  }
  return { data: result, loadedAt: response.loadedAt }
}

export function findFeedSnapshot(
  queryClient: QueryClient,
  feedId: string,
  params: Record<string, unknown> | undefined,
): FeedSnapshotQuery | undefined {
  const queries = queryClient.getQueryCache()
    .findAll({ queryKey: FEED_QUERY_KEY })
    .filter(query => query.state.data !== undefined)

  for (const query of queries) {
    const snapshot = readFeedSnapshotQuery(query.state.data, feedId)
    if (!snapshot) continue
    const target = createFeedQueryTarget(feedId, snapshot.data.feed, params)
    // Compare hashes, not keys: normalized targets with equal semantics can serialize to different key arrays.
    if (query.queryHash === getFeedQueryHash(target)) {
      return snapshot
    }
  }
}
