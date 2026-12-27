import type { Accessor } from "solid-js"
import type { RankingHistoryFeed } from "@/lib/feed/ranking-history"
import type { CardRow } from "@/lib/feed/item-layout"
import { getCardRowKey } from "@/lib/feed/item-layout"
import { VirtualList } from "@newsnext/ui/components/virtual-list"
import { motionDuration } from "@newsnext/ui/lib/animate"
import { cn } from "@newsnext/ui/lib/utils"
import { createEffect, createSignal } from "solid-js"
import { NewsItemLink, NewsItemSummary } from "./news-item-row"

interface Props {
  items: CardRow[]
  rankingHistory?: RankingHistoryFeed
  scrollElement: HTMLDivElement | null
}
const RANK_CHANGE_VISIBLE_MS = 3000
function useRankChanges(items: Accessor<CardRow[]>) {
  interface State {
    ranks: Map<string, number>
    changes: Record<string, number>
  }
  const [state, setState] = createSignal<State>((previous) => {
    const ranks = new Map<string, number>()
    const changes: Record<string, number> = {}
    for (const { primary, rowKey: key, position: rank } of items()) {
      if (!primary) continue
      ranks.set(key, rank)
      const before = previous?.ranks.get(key)
      if (before !== undefined && before !== rank)
        changes[key] = before - rank
    }
    return { ranks, changes }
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
      getItemKey={getCardRowKey}
      flowRows
      items={props.items}
      scrollElement={props.scrollElement}
      estimateSize={60}
      renderItem={(item, index) => (
        <div class={cn("pb-(--inset-panel)", index() === props.items.length - 1 && "pb-0")}>
          <NewsItemLink row={item()} previewItems={props.items} previewIndex={index()} rankingHistory={props.rankingHistory} class="items-center gap-2">
            <span class="flex min-h-6 w-6 shrink-0 self-stretch items-center justify-center rounded-full bg-muted text-sm opacity-80">
              {item().position}
            </span>
            <RankChangeBadge diff={rankChanges()[item().rowKey]} />
            <NewsItemSummary item={item().value} />
          </NewsItemLink>
        </div>
      )}
    />
  )
}
