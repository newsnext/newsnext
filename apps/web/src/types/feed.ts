import type { FeedDescriptor, FeedMetadata, LiveCardDefaults, LiveCardMetadata, NewsItem, SemanticPicture } from "@newsnext/sdk/models"

export type { FeedDescriptor, NewsItem, SemanticPicture }
/**
 * Frontend Feed shape used by draggable LiveCards and Boards.
 * `id` is the LiveCard identifier carried by the LiveCard projection.
 */
export type LiveCardViewModel = Omit<FeedDescriptor, "id" | "metadata"> & {
  feedMetadata: FeedMetadata
  metadata: LiveCardMetadata
  id: string
  feedId: string
  browserConnectionId?: string
  boardId: string | null
  createdAt?: number
  cardDefaults?: LiveCardDefaults
  metadataValue?: LiveCardMetadata
  paramsValue?: Record<string, unknown>
}
