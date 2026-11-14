import type { Accessor } from "solid-js"
import type { FeedDescriptor } from "@/types/feed"
import { createMemo } from "solid-js"
import { resolveFeedIcon } from "@/lib/feed"
import { feedIconSettings } from "@/store/settings"

export function useFeedIcon(feed: Accessor<Pick<FeedDescriptor, "source">>): Accessor<string | undefined> {
  return createMemo(() => resolveFeedIcon(feed().source.icon, feed().source.baseUrl, feedIconSettings().template))
}
