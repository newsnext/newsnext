import type {
  FeedDescriptor,
  FeedMetadata,
  FeedLoaderResult,
} from "./feed.js"

export type LoadedFeedDescriptor = Pick<
  FeedDescriptor,
  "id" | "metadata" | "network" | "params" | "source" | "version"
>

export interface FeedLoadResult extends FeedLoaderResult {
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
