import type { FeedDescriptor, FeedMetadata, FeedTextPart, LiveCardMetadata } from "@newsnext/sdk/models"
import type { NewsItem, SemanticPicture } from "@newsnext/shared/types"

export type { FeedDescriptor, NewsItem, SemanticPicture }

/**
 * Frontend Feed shape used by draggable LiveCards and Boards.
 * `id` is the LiveCard identifier carried by the LiveCard projection.
 */
export type LiveCardViewModel = Omit<FeedDescriptor, "id" | "metadata"> & {
  feedMetadata: FeedMetadata
  metadata: LiveCardMetadata
  titleParts?: FeedTextPart[]
  id: string
  feedId: string
  boardId: string | null
  createdAt?: number
  workerId?: string
  initialMetadata?: FeedDescriptor["metadata"]
  metadataValue?: LiveCardMetadata
  paramsValue?: Record<string, unknown>
}
