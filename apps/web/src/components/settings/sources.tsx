import type { FeedDescriptor } from "@/typings/feed"
import { resolveFeedMetadata } from "@newsnext/source-engine/core"
import { Button } from "@newsnext/ui/components/button"
import { Input } from "@newsnext/ui/components/input"
import { overlayScrollbarsRef } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { FeedIcon } from "@/components/card-shell/feed-icon"
import { ConfigSection } from "@/components/common/config-section"
import { useFeedIcon } from "@/hooks/use-feed-icon"
import { useI18n } from "@/hooks/use-i18n"
import { actions } from "@/lib/actions"

export function FeedsSettings(): React.JSX.Element {
  const { t } = useI18n()
  const [search, setSearch] = useState("")
  const catalog = useQuery({
    queryKey: ["feed-catalog"],
    queryFn: () => actions.feed.list(),
    select: feeds => feeds.map(feed => ({ ...feed, metadata: resolveFeedMetadata(feed) })),
    networkMode: "always",
  })
  const query = search.trim().toLowerCase()
  const availableFeeds = catalog.data ?? []
  const feeds = query
    ? availableFeeds.filter(feed => [
        feed.id,
        feed.source.title,
        feed.metadata.name,
        feed.metadata.icon,
        feed.metadata.description,
      ].some(value => value?.toLowerCase().includes(query)))
    : availableFeeds

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ConfigSection
        className="shrink-0 pt-6.5 pr-6.5 pl-4 sm:pt-8.5 sm:pr-8.5 sm:pl-6"
        title={t("sources")}
        description={t("sourcesDescription")}
        titleAccessory={catalog.data && (
          <span className="text-xs font-normal text-muted-foreground" role="status">
            {t("feedCount", { count: feeds.length, total: catalog.data.length })}
          </span>
        )}
        surface={false}
      >
        <Input
          type="search"
          aria-label={t("searchFeeds")}
          placeholder={t("searchFeeds")}
          value={search}
          onChange={event => setSearch(event.target.value)}
        />
      </ConfigSection>
      {/* Keep the list on its own composited viewport beneath the fixed search controls. */}
      <div
        ref={overlayScrollbarsRef}
        tabIndex={0}
        role="region"
        aria-label={t("sources")}
        className="mt-3 min-h-0 flex-1 transform-gpu overflow-y-auto pr-6.5 pb-6.5 pl-4 sm:pr-8.5 sm:pb-8.5 sm:pl-6"
      >
        {catalog.isPending
          ? <p role="status" className="px-2.5 py-4 text-sm text-muted-foreground">{t("loadingFeeds")}</p>
          : catalog.isError
            ? (
                <div role="alert" className="space-y-2 px-2.5 py-4">
                  <p className="text-sm text-destructive">{t("loadFeedsFailed")}</p>
                  <Button size="sm" variant="outline" disabled={catalog.isFetching} onClick={() => void catalog.refetch()}>
                    {t("retry")}
                  </Button>
                </div>
              )
            : feeds.length === 0
              ? <p role="status" className="px-2.5 py-4 text-sm text-muted-foreground">{t("noFeedsFound")}</p>
              : (
                  <ul className="divide-y divide-border/50">
                    {feeds.map(feed => <FeedRow key={feed.id} feed={feed} />)}
                  </ul>
                )}
      </div>
    </div>
  )
}

function FeedRow({ feed }: { feed: FeedDescriptor }): React.JSX.Element {
  const icon = useFeedIcon(feed)
  const title = feed.metadata.name || feed.source.title

  return (
    <li className="flex min-w-0 gap-3 px-2.5 py-3">
      <FeedIcon icon={icon} title={feed.source.title} color={feed.source.color} size="sm" />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
          <span className="wrap-anywhere font-medium">{title}</span>
          {feed.metadata.label && <span className="text-xs text-muted-foreground">{feed.metadata.label}</span>}
        </div>
        {title !== feed.source.title && <p className="text-xs text-muted-foreground">{feed.source.title}</p>}
        {feed.metadata.description && <p className="wrap-anywhere text-xs text-muted-foreground">{feed.metadata.description}</p>}
        <p className="wrap-anywhere font-mono text-xs text-muted-foreground">{feed.id}</p>
      </div>
    </li>
  )
}
