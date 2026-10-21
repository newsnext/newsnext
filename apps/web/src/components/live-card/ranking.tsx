import type { SourceText } from "@newsnext/sdk/models"
import type { RankingHistorySource } from "@/lib/ranking-history"
import type { NewsItem } from "@/typings/source"
import { VirtualList } from "@newsnext/ui/components/virtual-list"
import { cn } from "@newsnext/ui/lib/utils"
import { AnimatePresence, m } from "motion/react"
import { useEffect, useState } from "react"
import { NewsItemLink, NewsItemSummary } from "./news-item-common"

interface Props {
  items: NewsItem[]
  annotations?: SourceText[]
  rankingHistory?: RankingHistorySource
  markScale?: number
  scrollElement: HTMLDivElement | null
}

const RANK_CHANGE_VISIBLE_MS = 3000

interface RankChangeState {
  items: NewsItem[]
  changes: Record<string, number>
}

function getRankChanges(previousItems: NewsItem[], items: NewsItem[]): Record<string, number> {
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

function useRankChanges(items: NewsItem[]): Record<string, number> {
  const [rankChangeState, setRankChangeState] = useState<RankChangeState>(() => ({
    items,
    changes: {},
  }))

  if (rankChangeState.items !== items) {
    setRankChangeState({
      items,
      changes: getRankChanges(rankChangeState.items, items),
    })
  }

  useEffect(() => {
    if (!Object.keys(rankChangeState.changes).length) {
      return
    }

    const timer = window.setTimeout(() => {
      setRankChangeState(prev => ({
        ...prev,
        changes: {},
      }))
    }, RANK_CHANGE_VISIBLE_MS)

    return () => window.clearTimeout(timer)
  }, [rankChangeState.changes])

  return rankChangeState.changes
}

function RankChangeBadge({ diff }: { diff?: number }) {
  return (
    <AnimatePresence>
      {!!diff && (
        <m.span
          aria-hidden="true"
          initial={{ opacity: 0, transform: "translateY(-12px)" }}
          animate={{ opacity: 0.75, transform: "translateY(-6px)" }}
          exit={{ opacity: 0, transform: "translateY(-12px)" }}
          transition={{ duration: 0.2 }}
          className={cn(
            "absolute left-1 top-0 text-xs font-medium leading-none",
            diff < 0 ? "text-green-500" : "text-red-500",
          )}
        >
          {diff > 0 ? `+${diff}` : diff}
        </m.span>
      )}
    </AnimatePresence>
  )
}

export function Ranking({ items, annotations, rankingHistory, markScale, scrollElement }: Props) {
  const rankChanges = useRankChanges(items)

  return (
    <VirtualList
      items={items}
      scrollElement={scrollElement}
      estimateSize={60}
      itemClassName="pb-2 last:pb-0"
      renderItem={(item, index) => (
        <NewsItemLink
          item={item}
          annotation={annotations?.[index]}
          markScale={markScale}
          previewItems={items}
          previewIndex={index}
          previewAnnotations={annotations}
          rankingHistory={rankingHistory}
          className="relative flex items-center gap-2 rounded-xl transition-colors hover:bg-muted"
        >
          <span className="flex min-h-6 w-6 shrink-0 self-stretch items-center justify-center rounded-full bg-muted text-sm opacity-80">
            {index + 1}
          </span>
          <RankChangeBadge diff={rankChanges[item.url]} />
          <NewsItemSummary
            item={item}
            annotation={annotations?.[index]}
            markScale={markScale}
          />
        </NewsItemLink>
      )}
    />
  )
}
