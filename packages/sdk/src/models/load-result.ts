import type { FEED_KINDS } from "../values/feed.js"
import type {
  FeedDescriptor,
  FeedMetadata,
} from "./feed.js"
import type { NewsItem } from "./items.js"

export type LoadedFeedDescriptor = Pick<
  FeedDescriptor,
  "id" | "metadata" | "network" | "params" | "source" | "version"
>

export type FeedKind = typeof FEED_KINDS[number]

export interface FeedEntry {
  /** One-based order before filtering. A source rank only in a ranking collection. */
  position: number
  value: NewsItem
}

export interface FeedCollection {
  kind: FeedKind
  items: FeedEntry[]
  /** Number of items hidden by block rules, omitted when none were hidden. */
  blockedCount?: number
}

export interface FeedLoadResult extends FeedCollection {
  metadata?: FeedMetadata
  feed: LoadedFeedDescriptor
  /** Keys inherited from the Feed rather than supplied by the loader. */
  defaultedFields?: (keyof FeedMetadata)[]
}

export interface FeedLoadResponse {
  fetchProtected: boolean
  fetchedAt: number
  loadedAt: number
  params: Record<string, unknown>
  result: FeedLoadResult
}
