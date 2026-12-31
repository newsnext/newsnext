import type { liveCardReadResultSchema, liveCardSummarySchema } from "../schemas/collection.js"
import type { SchemaValue } from "../schemas/common.js"
import type { CardMetadata } from "./card.js"
import type { FeedMetadata } from "./feed.js"
import type { SourceIdentity } from "./source.js"
import type { FeedTitle } from "./text.js"

export type LiveCardDefaults = Omit<FeedMetadata, "type">

export interface LiveCard extends LiveCardPatch {
  /** Saved browser connection for extension requests. Omit to follow the default. */
  browserConnectionId?: string
  id: string
  boardId: string
  /** Stable history namespace, independent of the selected browser. */
  historyScopeId: string
  feedId: string
  /** Immutable source presentation captured when the LiveCard is created. */
  source: SourceIdentity
  /** Card-specific defaults from Radar or OPML, separate from user overrides. */
  defaultMetadata?: LiveCardDefaults
  createdAt: number
}

/** Explicit presentation overrides; Feed identity stays in the automatic metadata. */
export interface LiveCardMetadata extends Omit<CardMetadata, "color" | "title"> {
  title?: FeedTitle
}
export const LIVE_CARD_METADATA_KEYS = ["title", "badge", "desc", "home"] as const satisfies readonly (keyof LiveCardMetadata)[]

export interface LiveCardPatch {
  params?: Record<string, unknown>
  metadata?: LiveCardMetadata
}

/** Read-only presentation shared by Board, search and full card reads. */
export type LiveCardSummary = SchemaValue<typeof liveCardSummarySchema>

/** Content is loaded only for active cards; definitions live in the Feed catalog. */
export type LiveCardReadResult = SchemaValue<typeof liveCardReadResultSchema>
