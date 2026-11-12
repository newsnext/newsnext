import type { FeedDescriptor } from "@newsnext/sdk/models"

export const FEED_QUERY_KEY = ["feed"] as const
export interface LiveCardQueryTarget {
  cardId: string
}
export interface DraftFeedQueryTarget {
  params: Record<string, unknown>
  feedId: string
  version: number
}
export type FeedQueryTarget = LiveCardQueryTarget | DraftFeedQueryTarget
export function createFeedQueryTarget(feedId: string, feed: Pick<FeedDescriptor, "version">, params: Record<string, unknown> = {}): DraftFeedQueryTarget {
  return {
    params,
    feedId,
    version: feed.version,
  }
}
export function getFeedQueryKey(target: FeedQueryTarget): readonly [
  "card",
  string,
] | readonly [
  "feed",
  string,
  number,
  Record<string, unknown>,
] {
  if ("cardId" in target) {
    return ["card", target.cardId]
  }
  return [
    ...FEED_QUERY_KEY,
    target.feedId,
    target.version,
    target.params,
  ]
}
