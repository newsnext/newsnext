import type { CardMetadata } from "./card.js"
import type { FeedDescriptor, FeedMetadata } from "./feed.js"
import type { FeedCollection } from "./load-result.js"
import type { SourceIdentity } from "./source.js"
import type { FeedTitle } from "./text.js"

export type LiveCardDefaults = Omit<FeedMetadata, "type">

export interface LiveCard {
  /** Saved browser connection for extension requests. Omit to follow the default. */
  browserConnectionId?: string
  cardId: string
  /** Stable history namespace, independent of the selected browser. */
  historyScopeId: string
  feedId: string
  /** Immutable source presentation captured when the LiveCard is created. */
  source: SourceIdentity
  /** Card-specific Feed defaults from Radar or OPML. User edits live in patch.metadata. */
  metadata?: LiveCardDefaults
  patch: LiveCardPatch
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
export interface LiveCardSummary {
  cardId: string
  /** Canonical stored inputs, independent of normalized content parameters. */
  inputKey: string
  /** Daemon-issued order for an internally consistent card view. */
  revision: number
  definitionStatus: "pending" | "available" | "missing"
  feed: Pick<FeedDescriptor, "id" | "version" | "source"> | null
  /** Automatic presentation before personal overrides. */
  metadata?: FeedMetadata
}

/** Content is loaded only for active cards; definitions live in the Feed catalog. */
export interface LiveCardReadResult extends LiveCardSummary {
  content: FeedCollection & {
    params: Record<string, unknown>
    feedVersion: number
    fetchedAt: number
  } | null
}
