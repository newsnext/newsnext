import type { Accessor } from "solid-js"
import type { RankingHistoryFeed } from "@/lib/feed/ranking-history"
import type { NewsItem } from "@/types/feed"
import { getNewsItemKey } from "@newsnext/sdk/models"
import { VirtualList } from "@newsnext/ui/components/virtual-list"
import { motionDuration } from "@newsnext/ui/lib/animate"
import { cn } from "@newsnext/ui/lib/utils"
import { createEffect, createSignal } from "solid-js"
import { NewsItemLink, NewsItemSummary } from "./news-item-row"

interface Props {
  items: NewsItem[]
  rankingHistory?: RankingHistoryFeed
  scrollElement: HTMLDivElement | null
}
const RANK_CHANGE_VISIBLE_MS = 3000
function getRankChanges(previousItems: Pick<NewsItem, "id" | "url">[], items: Pick<NewsItem, "id" | "url">[]): Record<string, number> {
  if (!previousItems.length || !items.length) {
    return {}
  }
  const previousIndexByKey = new Map(previousItems.map((item, index) => [getNewsItemKey(item), index]))
  const rankChanges: Record<string, number> = {}
  items.forEach((item, index) => {
    const previousIndex = previousIndexByKey.get(getNewsItemKey(item))
    // New arrivals have no previous rank; avoid a burst of artificial climbs on refresh.
    if (previousIndex === undefined) {
      return
    }
    const diff = previousIndex - index
    if (diff !== 0) {
      rankChanges[getNewsItemKey(item)] = diff
    }
  })
  return rankChanges
}
function useRankChanges(items: Accessor<NewsItem[]>) {
  interface State {
    items: Pick<NewsItem, "id" | "url">[]
    changes: Record<string, number>
  }
  const [state, setState] = createSignal<State>((previous) => {
    const current = items().map(item => ({ id: item.id, url: item.url }))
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
  return <>{visibleDiff() && <span aria-hidden="true" class={cn("absolute left-1 top-0 text-xs font-medium leading-none opacity-75 animate-[newsnext-rank-change_3.2s_both] motion-reduce:-translate-y-1.5 motion-reduce:animate-none", visibleDiff()! < 0 ? "text-green-500" : "text-red-500")}>{visibleDiff()! > 0 ? `+${visibleDiff()}` : visibleDiff()}</span>}</>
}
export function Ranking(props: Props) {
  const rankChanges = useRankChanges(() => props.items)
  return (
    <VirtualList
      getItemKey={getNewsItemKey}
      flowRows
      items={props.items}
      scrollElement={props.scrollElement}
      estimateSize={60}
      renderItem={(item, index) => (
        <div class={cn("pb-2", index() === props.items.length - 1 && "pb-0")}>
          <NewsItemLink item={item()} previewItems={props.items} previewIndex={index()} rankingHistory={props.rankingHistory} class="relative flex items-center gap-2 rounded-xl transition-[background-color] hover:bg-muted">
            <span class="flex min-h-6 w-6 shrink-0 self-stretch items-center justify-center rounded-full bg-muted text-sm opacity-80">
              {index() + 1}
            </span>
            <RankChangeBadge diff={rankChanges()[getNewsItemKey(item())]} />
            <NewsItemSummary item={item()} />
          </NewsItemLink>
        </div>
      )}
    />
  )
}
