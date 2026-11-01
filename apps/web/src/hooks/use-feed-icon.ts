import type { Accessor } from "solid-js"
import type { FeedDescriptor } from "@/typings/feed"
import { createMemo } from "solid-js"
import { resolveFeedIcon } from "@/lib/feed"
import { feedIconSettings as storeFeedIconSettings } from "@/store/settings"

type FeedIconDescriptor = Pick<FeedDescriptor, "source"> & {
  metadata?: {
    home?: string
    url?: string
  }
}
export function useFeedIcon(feed: Accessor<FeedIconDescriptor>): Accessor<string | undefined> {
  const settings = storeFeedIconSettings
  return createMemo(() => resolveFeedIcon(feed().source.icon, feed().metadata?.home ?? feed().metadata?.url, settings().template))
}
