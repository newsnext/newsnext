import type { CardMetadata } from "./card.js"
import type { FeedDescriptor, FeedMetadata, FeedPresentationType } from "./feed.js"
import type { FeedLoadResponse } from "./load-result.js"
import type { SourceIdentity } from "./source.js"
import type { FeedTitle } from "./text.js"

export interface LiveCard {
  cardId: string
  /** Stable history namespace, independent of the selected browser. */
  historyScopeId: string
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

/** Current execution availability and the last compatible successful result are independent. */
export interface LiveCardReadResult {
  /** Omitted until its Source resolves; null means the definition is unavailable. */
  definition?: FeedDescriptor | null
  snapshot: FeedLoadResponse | null
  checkedAt: number
  /** Stored inputs this result describes, before Feed parameter normalization. */
  request: Pick<LiveCard, "feedId" | "initialMetadata"> & { params: Record<string, unknown> }
  /** Automatic presentation resolved by the daemon, before personal overrides. */
  metadata?: FeedMetadata
}

/** Read-only presentation projected from the definition or its retained snapshot. */
export interface LiveCardSummary {
  cardId: string
  checkedAt: number
  loadedAt: number | null
  definitionAvailable: boolean
  /** Current definition, or the captured Feed presentation when the definition is missing. */
  feed: FeedDescriptor | null
  metadata?: FeedMetadata
}
