import type { FeedDescriptor, FeedLoaderResult, FeedLoadResult } from "@newsnext/sdk/models"

export function toFeedLoadResult(
  feed: Pick<FeedDescriptor, "capabilities" | "metadata" | "params" | "source" | "version">,
  feedId: string,
  result: FeedLoaderResult,
): FeedLoadResult {
  return {
    ...result,
    feed: {
      capabilities: feed.capabilities,
      id: feedId,
      metadata: feed.metadata,
      params: feed.params,
      source: feed.source,
      version: feed.version,
    },
  }
}
