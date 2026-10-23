import type {
  FeedDescriptor,
  FeedLoaderResult,
} from "./feed.js"

export type LoadedFeedDescriptor = Pick<
  FeedDescriptor,
  "capabilities" | "id" | "metadata" | "params" | "source" | "version"
>

export interface FeedLoadResult extends FeedLoaderResult {
  feed: LoadedFeedDescriptor
}

export interface FeedLoadResponse {
  fetchProtected: boolean
  fetchedAt: number
  loadedAt: number
  params: Record<string, unknown>
  result: FeedLoadResult
}
