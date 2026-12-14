import type { FeedDescriptor } from "@newsnext/sdk/models"
import type { RuntimeFeed } from "./types"

export function toFeedDescriptor(id: string, feed: Omit<RuntimeFeed, "loader"> & { loader: unknown }): FeedDescriptor {
  const { loader: _loader, ...descriptor } = feed
  return {
    ...descriptor,
    id,
  }
}
