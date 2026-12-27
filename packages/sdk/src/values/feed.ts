/**
 * Source category: the source's primary product experience, not an
 * individual feed, topic, country, or loader type.
 */
export const CATEGORY_IDS = [
  "social",
  "forum",
  "news",
  "finance",
  "developer",
  "entertainment",
] as const

export const FEED_PRESENTATION_TYPES = ["list", "ranking"] as const
export const FEED_KINDS = [...FEED_PRESENTATION_TYPES, "timeline"] as const

export const NEWS_ITEM_STAT_KEYS = ["likes", "comments", "reposts", "views", "stars", "score"] as const
