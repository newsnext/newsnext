import type { FeedDescriptor } from "./feed.js"
import type { feedCollectionSchema, feedLoadResponseSchema } from "../schemas/collection.js"
import type { SchemaValue } from "../schemas/common.js"

type LoadResponse = SchemaValue<typeof feedLoadResponseSchema>
type LoadResult = LoadResponse["content"]

export type LoadedFeedDescriptor = Pick<FeedDescriptor, keyof LoadResult["feed"]>

export type FeedCollection = SchemaValue<typeof feedCollectionSchema>
/** One-based positions are assigned before filtering. Only rankings imply a source rank. */
export type FeedEntry = FeedCollection["items"][number]

export interface FeedLoadResult extends Omit<LoadResult, "feed"> {
  feed: LoadedFeedDescriptor
}

export interface FeedLoadResponse extends Omit<LoadResponse, "content"> {
  content: FeedLoadResult
}
