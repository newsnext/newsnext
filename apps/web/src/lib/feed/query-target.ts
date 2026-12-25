export const FEED_QUERY_KEY = ["feed"] as const
export interface LiveCardQueryTarget {
  cardId: string
}
export interface DraftFeedQueryTarget {
  browserConnectionId?: string
  params: Record<string, unknown>
  feedId: string
  version: number
}
export type FeedQueryTarget = LiveCardQueryTarget | DraftFeedQueryTarget
export function getFeedQueryKey(target: FeedQueryTarget) {
  if ("cardId" in target) return ["card", target.cardId] as const
  return [...FEED_QUERY_KEY, target.feedId, target.browserConnectionId, target.version, target.params] as const
}
