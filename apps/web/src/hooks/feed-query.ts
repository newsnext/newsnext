import type { FeedQueryTarget } from "@/lib/feed/query-target"
import { queryOptions } from "@tanstack/react-query"
import {
  FEED_QUERY_REFETCH_INTERVAL_MS,
  FEED_QUERY_STALE_TIME_MS,
  loadFeed,
  loadLiveCard,
  readLiveCardSnapshot,
} from "@/lib/feed"
import { getFeedQueryKey } from "@/lib/feed/query-target"

export type { FeedQueryTarget } from "@/lib/feed/query-target"
const LIVE_CARD_SNAPSHOT_QUERY_KEY = ["live-card-snapshot"] as const

export function getLiveCardSnapshotQueryKey(cardId: string) {
  return [...LIVE_CARD_SNAPSHOT_QUERY_KEY, cardId] as const
}

export function getLiveCardSnapshotQueryOptions(cardId: string) {
  return queryOptions({
    gcTime: 0,
    queryKey: getLiveCardSnapshotQueryKey(cardId),
    queryFn: ({ signal }) => readLiveCardSnapshot(cardId, signal),
    networkMode: "offlineFirst",
    retry: false,
    // One repository read initializes all active observers. Successful refreshes
    // replace it explicitly; inactive snapshots are discarded and read again.
    staleTime: Infinity,
  })
}

export function getLiveCardSnapshotMetadataQueryOptions(cardId: string) {
  return queryOptions({
    ...getLiveCardSnapshotQueryOptions(cardId),
    select: snapshot => snapshot?.result.metadata,
  })
}

export {
  createFeedQueryTarget,
  createLiveCardQueryTarget,
  FEED_QUERY_KEY,
  getFeedQueryHash,
  getFeedQueryKey,
  LIVE_CARD_QUERY_KEY,
} from "@/lib/feed/query-target"

export function getFeedQueryOptions(
  target: FeedQueryTarget,
) {
  return queryOptions({
    queryKey: getFeedQueryKey(target),
    queryFn: ({ signal }) => "cardId" in target
      ? loadLiveCard(target.cardId, signal)
      : loadFeed(target.feedId, target.params, signal),
    networkMode: "offlineFirst",
    refetchInterval: FEED_QUERY_REFETCH_INTERVAL_MS,
    refetchIntervalInBackground: false,
    // Never retry source loads: retries would bypass request protection and hammer failing origins.
    retry: false,
    staleTime: FEED_QUERY_STALE_TIME_MS,
  })
}
