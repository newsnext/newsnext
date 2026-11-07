import type { FeedLoadResponse, LiveCardReadResult } from "@newsnext/sdk/models"
import type { QueryClient } from "@tanstack/solid-query"
import type { FeedQueryTarget } from "@/lib/feed/query-target"
import { queryOptions } from "@tanstack/solid-query"
import { FEED_QUERY_REFETCH_INTERVAL_MS, FEED_QUERY_STALE_TIME_MS, loadFeed } from "@/lib/feed"
import { isLiveCardDefinitionMissing, loadLiveCardResult, shareLiveCardResult } from "@/lib/feed/live-card-results"
import { getFeedQueryKey } from "@/lib/feed/query-target"

export type { FeedQueryTarget } from "@/lib/feed/query-target"
export { createFeedQueryTarget, createLiveCardQueryTarget, FEED_QUERY_KEY, getFeedQueryHash, getFeedQueryKey, LIVE_CARD_QUERY_KEY } from "@/lib/feed/query-target"
export function getFeedQueryOptions(target: FeedQueryTarget, queryClient: QueryClient) {
  return queryOptions<FeedLoadResponse | LiveCardReadResult>({
    queryKey: getFeedQueryKey(target),
    queryFn: queryContext => "cardId" in target
      ? loadLiveCardResult(queryClient, target.cardId, queryContext.signal)
      : loadFeed(target.feedId, target.params, queryContext.signal),
    networkMode: "offlineFirst",
    refetchInterval: query => isLiveCardDefinitionMissing(query.state.data) ? false : FEED_QUERY_REFETCH_INTERVAL_MS,
    refetchOnWindowFocus: query => !isLiveCardDefinitionMissing(query.state.data),
    refetchOnReconnect: query => !isLiveCardDefinitionMissing(query.state.data),
    refetchOnMount: query => query.state.isInvalidated || !isLiveCardDefinitionMissing(query.state.data),
    refetchIntervalInBackground: false,
    // Never retry source loads: retries would bypass request protection and hammer failing origins.
    retry: false,
    staleTime: FEED_QUERY_STALE_TIME_MS,
    structuralSharing: "cardId" in target ? shareLiveCardResult : true,
  })
}
