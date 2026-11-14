import type { Color } from "./color.js"
import type { FeedDescriptor } from "./feed.js"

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

export type CategoryId = typeof CATEGORY_IDS[number]

/**
 * Source identity: title/icon/color/category describe the source and are
 * inherited by every feed. `color` never belongs in feed, card, or Radar
 * metadata — a card's palette always comes from its source.
 */
export interface SourceIdentity {
  /** Base for completed root-relative Source URLs; never a Feed-level setting. */
  baseUrl?: string
  title: string
  category?: CategoryId
  icon?: string
  color: Color
}

/** A platform and its available feeds. */
export interface SourceDescriptor extends SourceIdentity {
  id: string
  feeds: FeedDescriptor[]
}
