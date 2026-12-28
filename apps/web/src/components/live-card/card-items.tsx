import type { FeedType } from "@newsnext/sdk/models"
import type { JSX } from "@solidjs/web"
import type { RankingHistoryFeed } from "@/lib/feed/ranking-history"
import type { CardEntry } from "@/lib/feed/item-layout"
import { ImageRequestContext } from "@newsnext/ui/hooks/use-proxied-image"
import { createMemo, createSignal, Show, useContext } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"
import { getCardRows } from "@/lib/feed/item-layout"
import { FeedMarkScaleProvider } from "./feed-mark-scale"
import { Ranking } from "./ranking"
import { Timeline } from "./timeline"
import { UnorderedList } from "./unordered-list"

interface LiveCardItemsProps {
  items: CardEntry[]
  rankingHistory?: RankingHistoryFeed
  kind?: FeedType
  scrollElement: HTMLDivElement | null
}
export function CardNewsList(props: Omit<LiveCardItemsProps, "scrollElement"> & {
  feedKey: string
  blockedCount?: number
  fetching: boolean
  fallback?: JSX.Element
}) {
  const i18n = useI18n()
  const allBlocked = () => !props.items.length && !!props.blockedCount
  const [scrollElement, setScrollElement] = createSignal<HTMLDivElement | null>(null)
  return (
    <div data-slot="card-feed-scroll" ref={setScrollElement} onPointerDown={event => event.stopPropagation()} class="relative min-h-0 flex-1 overflow-y-auto p-(--inset-panel) last:curve-inherit">
      <div aria-busy={props.fetching ? "true" : "false"} class={allBlocked() ? "grid min-h-full place-items-center" : "min-h-full"}>
        {props.items.length > 0
          ? (
              <FeedMarkScaleProvider items={props.items} feedKey={props.feedKey}>
                <LiveCardItems items={props.items} rankingHistory={props.rankingHistory} kind={props.kind} scrollElement={scrollElement()} />
              </FeedMarkScaleProvider>
            )
          : allBlocked()
            ? <p role="status" class="text-center text-sm text-muted-foreground">{i18n.t("allItemsBlocked")}</p>
            : props.fallback}
      </div>
    </div>
  )
}

export function LiveCardItems(props: LiveCardItemsProps): JSX.Element {
  const scope = useContext(ImageRequestContext)
  const rows = createMemo(() => getCardRows(props.items, scope))
  return (
    <Show
      when={props.kind === "timeline"}
      fallback={props.kind === "ranking"
        ? <Ranking items={rows()} scrollElement={props.scrollElement} rankingHistory={props.rankingHistory} />
        : <UnorderedList items={rows()} scrollElement={props.scrollElement} />}
    >
      <Timeline items={rows()} scrollElement={props.scrollElement} />
    </Show>
  )
}
