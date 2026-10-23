import type { FeedDescriptor } from "@/typings/feed"
import { useAtomValue } from "jotai"
import { resolveFeedIcon } from "@/lib/feed"
import { feedIconSettingsAtom } from "@/store/settings"

type FeedIconDescriptor = Pick<FeedDescriptor, "source"> & { metadata?: { home?: string, url?: string } }

export function useFeedIcon(feed: FeedIconDescriptor): string | undefined {
  const settings = useAtomValue(feedIconSettingsAtom)
  return resolveFeedIcon(
    feed.source.icon,
    feed.metadata?.home ?? feed.metadata?.url,
    settings.template,
  )
}
