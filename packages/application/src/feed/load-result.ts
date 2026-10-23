import type { FeedDescriptor, FeedLoaderResult, FeedLoadResult } from "@newsnext/sdk/models"

import { resolveFeedMetadata } from "@newsnext/source-engine/core"

export function toFeedLoadResult(
  feed: Pick<FeedDescriptor, "capabilities" | "metadata" | "params" | "source" | "version" | "vars" | "baseUrl">,
  feedId: string,
  result: FeedLoaderResult,
  params: Record<string, unknown>,
): FeedLoadResult {
  return {
    ...result,
    feed: {
      capabilities: feed.capabilities,
      id: feedId,
      metadata: resolveFeedMetadata(feed, params),
      params: feed.params,
      source: feed.source,
      version: feed.version,
    },
  }
}
