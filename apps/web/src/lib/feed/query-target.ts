import type { FeedDescriptor } from "@newsnext/sdk/models"
import { normalizeFeedParams } from "@newsnext/source-engine/request"
import { hashKey } from "@tanstack/react-query"

export const FEED_QUERY_KEY = ["feed"] as const
export const LIVE_CARD_QUERY_KEY = ["card"] as const

export interface LiveCardQueryTarget {
  cardId: string
}

export interface DraftFeedQueryTarget {
  params: Record<string, unknown>
  feedId: string
  version: number
}

export type FeedQueryTarget = LiveCardQueryTarget | DraftFeedQueryTarget

export function createLiveCardQueryTarget(
  cardId: string,
): LiveCardQueryTarget {
  return { cardId }
}

export function createFeedQueryTarget(
  feedId: string,
  feed: Pick<FeedDescriptor, "params" | "version">,
  params: Record<string, unknown> = {},
): DraftFeedQueryTarget {
  return {
    params: normalizeFeedParams(feed, params),
    feedId,
    version: feed.version,
  }
}

export function getFeedQueryKey(
  target: FeedQueryTarget,
): readonly ["card", string]
  | readonly ["feed", string, number, Record<string, unknown>] {
  if ("cardId" in target) {
    return [...LIVE_CARD_QUERY_KEY, target.cardId]
  }
  return [
    ...FEED_QUERY_KEY,
    target.feedId,
    target.version,
    target.params,
  ]
}

export function getFeedQueryHash(target: FeedQueryTarget): string {
  return hashKey(getFeedQueryKey(target))
}
