import type { SourceText } from "@newsnext/sdk/models"
import type { NewsItem } from "@/typings/source"
import { VirtualList } from "@newsnext/ui/components/virtual-list"
import { cn } from "@newsnext/ui/lib/utils"
import { useCallback, useId } from "react"
import { useRelativeTimes } from "@/hooks/useRelativeTime"
import { NewsItemLink, NewsItemSummary } from "./news-item-common"
import { TimelineRail } from "./timeline-rail"

interface Props {
  items: NewsItem[]
  annotations?: SourceText[]
  markScale?: number
  scrollElement: HTMLDivElement | null
  times: readonly number[]
}

function getItemKey(item: NewsItem): string {
  return item.url
}

export function Timeline({ items, annotations, markScale, scrollElement, times }: Props) {
  const gradientId = useId().replace(/:/g, "")
  const timeLabels = useRelativeTimes(times)
  const renderItem = useCallback((item: NewsItem, index: number) => {
    const timeLabel = timeLabels[index]
    const showTimeLabel = index === 0 || timeLabel !== timeLabels[index - 1]

    return (
      <div className={cn("relative min-w-0 pb-2", index === items.length - 1 && "pb-0")}>
        <TimelineRail
          gradientId={gradientId}
          index={index}
          showLabel={showTimeLabel}
        />
        <NewsItemLink
          item={item}
          annotation={annotations?.[index]}
          markScale={markScale}
          previewItems={items}
          previewIndex={index}
          previewAnnotations={annotations}
          className="flex min-w-0 rounded-xl transition-colors outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-theme-400"
        >
          <div className="w-5 shrink-0" aria-hidden />
          <div className="min-w-0 flex flex-1 flex-col">
            {showTimeLabel && (
              <div className="-ml-4 mb-2 mt-1">
                <span className="inline-flex rounded-3xl bg-muted p-1 text-xs leading-none opacity-80">
                  {timeLabel}
                </span>
              </div>
            )}
            <NewsItemSummary
              item={item}
              annotation={annotations?.[index]}
              markScale={markScale}
            />
          </div>
        </NewsItemLink>
      </div>
    )
  }, [gradientId, annotations, items, markScale, timeLabels])

  return (
    <VirtualList
      items={items}
      getItemKey={getItemKey}
      preserveScrollPosition
      scrollElement={scrollElement}
      className="relative z-0"
      renderItem={renderItem}
    />
  )
}
