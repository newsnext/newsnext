import type { JSX } from "@solidjs/web"
import type { FeedDescriptor } from "@/types/feed"
import { feedText } from "@newsnext/sdk/models"
import { resolveFeedMetadata } from "@newsnext/source-engine/feed/metadata"
import { Button } from "@newsnext/ui/components/button"
import { Input } from "@newsnext/ui/components/input"
import { overlayScrollbarsRef } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { useQuery } from "@tanstack/solid-query"
import { createMemo, createSignal, For, Match, Switch } from "solid-js"
import { FeedIcon } from "@/components/card-shell/feed-icon"
import { ConfigSection } from "@/components/common/config-section"
import { FeedImageProvider } from "@/components/feed-image-provider"
import { useFeedIcon } from "@/hooks/use-feed-icon"
import { useI18n } from "@/hooks/use-i18n"
import { actions } from "@/lib/actions"
import { displayQuery } from "@/lib/display-query"

export function FeedsSettings(): JSX.Element {
  const i18n = useI18n()
  const [search, setSearch] = createSignal("")
  const catalog = displayQuery(useQuery(() => ({
    queryKey: ["feed-catalog"],
    queryFn: () => actions.feed.list(),
    select: feeds => feeds.map(feed => ({ ...feed, metadata: resolveFeedMetadata(feed) })),
    networkMode: "always",
  })))
  const query = createMemo(() => search().trim().toLowerCase())
  const availableFeeds = createMemo(() => catalog.data ?? [])
  const feeds = createMemo(() => query()
    ? availableFeeds().filter(feed => [
        feed.id,
        feed.source.title,
        feedText(feed.metadata.title),
        feed.metadata.icon,
        feed.metadata.description,
      ].some(value => value?.toLowerCase().includes(query())))
    : availableFeeds())
  return (
    <div class="flex h-full min-h-0 flex-col">
      <ConfigSection
        class="shrink-0 pt-6.5 pr-6.5 pl-4 sm:pt-8.5 sm:pr-8.5 sm:pl-6"
        title={i18n.t("sources")}
        titleAccessory={catalog.data && (
          <span class="text-xs font-normal text-muted-foreground" role="status">
            {i18n.t("feedCount", { count: feeds().length, total: catalog.data.length })}
          </span>
        )}
        surface={false}
      >
        <Input
          type="search"
          aria-label={i18n.t("searchFeeds")}
          placeholder={i18n.t("searchFeeds")}
          value={search()}
          onInput={(event) => {
            const value = event.currentTarget.value
            setSearch(value)
          }}
        />
      </ConfigSection>
      {/* Keep the list on its own composited viewport beneath the fixed search controls. */}
      <div ref={overlayScrollbarsRef()} tabindex={0} role="region" aria-label={i18n.t("sources")} class="mt-3 min-h-0 flex-1 transform-gpu overflow-y-auto pr-6.5 pb-6.5 pl-4 sm:pr-8.5 sm:pb-8.5 sm:pl-6">
        <Switch>
          <Match when={catalog.isPending}>
            <p role="status" class="px-2.5 py-4 text-sm text-muted-foreground">{i18n.t("loadingFeeds")}</p>
          </Match>
          <Match when={catalog.isError}>
            <div role="alert" class="space-y-2 px-2.5 py-4">
              <p class="text-sm text-destructive">{i18n.t("loadFeedsFailed")}</p>
              <Button size="sm" variant="secondary" disabled={catalog.isFetching} onClick={() => void catalog.refetch()}>
                {i18n.t("retry")}
              </Button>
            </div>
          </Match>
          <Match when={feeds().length === 0}>
            <p role="status" class="px-2.5 py-4 text-sm text-muted-foreground">{i18n.t("noFeedsFound")}</p>
          </Match>
          <Match when={true}>
            <ul class="divide-y divide-border/50">
              <For each={feeds()} keyed={feed => feed.id}>{feed => <FeedRow feed={feed()} />}</For>
            </ul>
          </Match>
        </Switch>
      </div>
    </div>
  )
}
function FeedRow(props: {
  feed: FeedDescriptor
}): JSX.Element {
  const icon = useFeedIcon(() => props.feed)
  const title = createMemo(() => feedText(props.feed.metadata.title) || props.feed.source.title)
  return (
    <li class="flex min-w-0 gap-3 px-2.5 py-3">
      <FeedImageProvider feedId={props.feed.id}>
        <FeedIcon icon={icon()} title={props.feed.source.title} color={props.feed.source.color} size="sm" />
      </FeedImageProvider>
      <div class="min-w-0 flex-1 space-y-1">
        <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
          <span class="wrap-anywhere font-medium">{title()}</span>
        </div>
        {title() !== props.feed.source.title && <p class="text-xs text-muted-foreground">{props.feed.source.title}</p>}
        {props.feed.metadata.description && <p class="wrap-anywhere text-xs text-muted-foreground">{props.feed.metadata.description}</p>}
        <p class="wrap-anywhere font-mono text-xs text-muted-foreground">{props.feed.id}</p>
      </div>
    </li>
  )
}
