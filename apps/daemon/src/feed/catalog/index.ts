import type { FeedDescriptor, FeedParamSchemaMap } from "@newsnext/sdk/models"
import type { PreparedFeedRequest } from "@newsnext/source-engine/request"
import type { RuntimeFeed } from "@newsnext/source-engine/types"
import { FeedRuntimeError, normalizeFeedParams, parseFeedId, toFeedDescriptor } from "@newsnext/source-engine/request"

export type FeedCatalog = Record<string, RuntimeFeed>

/** Read the owning application's current catalog; never cache it across hosts. */
export function createFeedCatalog(read: () => FeedCatalog) {
  async function loadFeedDescriptors(): Promise<FeedDescriptor[]> {
    return Object.entries(read()).map(([id, source]) => toFeedDescriptor(id, source))
  }

  async function resolveFeed(feedId: string): Promise<RuntimeFeed<any>> {
    const { source, feed } = parseFeedId(feedId)
    const feeds = read()
    const resolvedFeed = feeds[feedId]
    if (!resolvedFeed) {
      const hasSource = Object.keys(feeds).some(id => id.startsWith(`${source}:`))
      throw new FeedRuntimeError(
        hasSource ? "FEED_NOT_FOUND" : "SOURCE_NOT_FOUND",
        hasSource
          ? `Feed '${feed}' not found in Source '${source}'`
          : `Source '${source}' not found`,
      )
    }
    return resolvedFeed
  }

  async function loadFeedDescriptor(feedId: string): Promise<FeedDescriptor> {
    return toFeedDescriptor(feedId, await resolveFeed(feedId))
  }

  async function prepareFeedRequest<TParams extends FeedParamSchemaMap>(
    feedId: string,
    queryParams: Record<string, unknown> = {},
  ): Promise<PreparedFeedRequest<TParams>> {
    const feed = await resolveFeed(feedId) as RuntimeFeed<TParams>
    return { feed, params: normalizeFeedParams(feed, queryParams) }
  }

  return { loadFeedDescriptors, loadFeedDescriptor, prepareFeedRequest, resolveFeed }
}
