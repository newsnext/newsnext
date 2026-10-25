import type { FeedTitle } from "@newsnext/shared/types"
import type { CardMetadata } from "./card.js"
import type { FeedMetadata, FeedPresentationType } from "./feed.js"
import type { SourceIdentity } from "./source.js"

export interface LiveCard {
  cardId: string
  workerId: string
  /** Retained history identity when a different browser takes over execution. */
  historyWorkerId?: string
  feedId: string
  /** Immutable source presentation captured when the LiveCard is created. */
  source: SourceIdentity
  /** Automatic defaults generated when this LiveCard is created. Loader metadata fields may replace them. */
  initialMetadata?: FeedMetadata
  patch: LiveCardPatch
  createdAt: number
}

/** Explicit presentation overrides; Feed identity stays in the automatic metadata. */
export interface LiveCardMetadata extends Omit<CardMetadata, "color" | "title"> {
  title?: FeedTitle
  type?: FeedPresentationType
}
export const LIVE_CARD_METADATA_KEYS = ["title", "badge", "desc", "home", "type"] as const satisfies readonly (keyof LiveCardMetadata)[]

export interface LiveCardPatch {
  params?: Record<string, unknown>
  metadata?: LiveCardMetadata
}
