import type { Accessor } from "solid-js"
import type { NewsItem } from "@/types/feed"
import { getNewsItemKey } from "@newsnext/sdk/models"
import { VirtualList } from "@newsnext/ui/components/virtual-list"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo } from "solid-js"
import { useRelativeTimes } from "@/hooks/use-relative-time"
import { persistedSettings } from "@/store/settings"
import { NewsItemLink, NewsItemSummary } from "./news-item-row"
import { TimelineRail } from "./timeline-rail"

interface Props {
  items: NewsItem[]
  scrollElement: HTMLDivElement | null
  times: readonly number[]
}
export function Timeline(props: Props) {
  const scrollAnchoring = () => persistedSettings().appearance.timelineScrollAnchoring
  const timeLabels = useRelativeTimes(() => props.times)
  const renderItem = (item: Accessor<NewsItem>, index: Accessor<number>) => {
    const timeLabel = createMemo(() => timeLabels()[index()])
    const showTimeLabel = createMemo(() => index() === 0 || timeLabel() !== timeLabels()[index() - 1])
    return (
      <div class={cn("relative min-w-0 pb-2", index() === props.items.length - 1 && "pb-0")}>
        <TimelineRail showLabel={showTimeLabel()} />
        <NewsItemLink item={item()} previewItems={props.items} previewIndex={index()} class="flex min-w-0 rounded-xl transition-[background-color] outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-theme-400">
          <div class="w-5 shrink-0" aria-hidden="true" />
          <div class="min-w-0 flex flex-1 flex-col">
            {showTimeLabel() && (
              <div class="-ml-4 mb-2 mt-1">
                <span class="inline-flex rounded-3xl bg-muted p-1 text-xs leading-none opacity-80">
                  {timeLabel()}
                </span>
              </div>
            )}
            <NewsItemSummary item={item()} />
          </div>
        </NewsItemLink>
      </div>
    )
  }
  return (
    <VirtualList
      items={props.items}
      getItemKey={getNewsItemKey}
      flowRows
      preserveScrollPosition={scrollAnchoring()}
      scrollElement={props.scrollElement}
      class={cn("relative z-0", !scrollAnchoring() && "[overflow-anchor:none]")}
      renderItem={renderItem}
    />
  )
}
