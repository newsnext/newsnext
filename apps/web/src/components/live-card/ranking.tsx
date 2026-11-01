import type { Accessor } from "solid-js"
import type { RankingHistoryFeed } from "@/lib/ranking-history"
import type { NewsItem } from "@/typings/feed"
import { VirtualList } from "@newsnext/ui/components/virtual-list"
import { motionDuration } from "@newsnext/ui/lib/animate"
import { cn } from "@newsnext/ui/lib/utils"
import { createEffect, createSignal } from "solid-js"
import { NewsItemLink, NewsItemSummary } from "./news-item-common"

interface Props {
  items: NewsItem[]
  rankingHistory?: RankingHistoryFeed
  markScale?: number
  scrollElement: HTMLDivElement | null
}
const RANK_CHANGE_VISIBLE_MS = 3000
function getRankChanges(previousItems: Pick<NewsItem, "url">[], items: Pick<NewsItem, "url">[]): Record<string, number> {
  if (!previousItems.length || !items.length) {
    return {}
  }
  const previousIndexByUrl = new Map(previousItems.map((item, index) => [item.url, index]))
  const rankChanges: Record<string, number> = {}
  items.forEach((item, index) => {
    const previousIndex = previousIndexByUrl.get(item.url)
    // New arrivals have no previous rank; avoid a burst of artificial climbs on refresh.
    if (previousIndex === undefined) {
      return
    }
    const diff = previousIndex - index
    if (diff !== 0) {
      rankChanges[item.url] = diff
    }
  })
  return rankChanges
}
function useRankChanges(items: Accessor<NewsItem[]>) {
  interface State {
    items: Pick<NewsItem, "url">[]
    changes: Record<string, number>
  }
  const [state, setState] = createSignal<State>((previous) => {
    const current = items().map(item => ({ url: item.url }))
    return { items: current, changes: getRankChanges(previous?.items ?? [], current) }
  })
  createEffect(() => state().changes, (changes) => {
    if (!Object.keys(changes).length)
      return
    const timer = window.setTimeout(() => setState(previous => ({ ...previous, changes: {} })), RANK_CHANGE_VISIBLE_MS)
    return () => window.clearTimeout(timer)
  })
  return () => state().changes
}
function RankChangeBadge(props: {
  diff?: number
}) {
  const [visibleDiff, setVisibleDiff] = createSignal<number | undefined>(previous => props.diff || previous)
  createEffect(() => props.diff, (diff) => {
    if (diff)
      return
    const timeout = setTimeout(setVisibleDiff, motionDuration(0.2) * 1000, undefined)
    return () => clearTimeout(timeout)
  })
  return <>{visibleDiff() && <span aria-hidden="true" class={cn("absolute left-1 top-0 text-xs font-medium leading-none opacity-75 -translate-y-1.5 animate-[newsnext-rank-change_3.2s_both] motion-reduce:animate-none", visibleDiff()! < 0 ? "text-green-500" : "text-red-500")}>{visibleDiff()! > 0 ? `+${visibleDiff()}` : visibleDiff()}</span>}</>
}
export function Ranking(props: Props) {
  const rankChanges = useRankChanges(() => props.items)
  return (
    <VirtualList
      getItemKey={item => item.url}
      items={props.items}
      scrollElement={props.scrollElement}
      estimateSize={60}
      itemClassName="pb-2 last:pb-0"
      renderItem={(item, index) => (
        <NewsItemLink item={item()} markScale={props.markScale} previewItems={props.items} previewIndex={index()} rankingHistory={props.rankingHistory} class="relative flex items-center gap-2 rounded-xl transition-colors hover:bg-muted">
          <span class="flex min-h-6 w-6 shrink-0 self-stretch items-center justify-center rounded-full bg-muted text-sm opacity-80">
            {index() + 1}
          </span>
          <RankChangeBadge diff={rankChanges()[item().url]} />
          <NewsItemSummary item={item()} markScale={props.markScale} />
        </NewsItemLink>
      )}
    />
  )
}
