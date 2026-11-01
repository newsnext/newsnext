import type { Accessor } from "solid-js"
import type { NewsItem } from "@/typings/feed"
import { VirtualList } from "@newsnext/ui/components/virtual-list"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo, createUniqueId } from "solid-js"
import { useRelativeTimes } from "@/hooks/useRelativeTime"
import { NewsItemLink, NewsItemSummary } from "./news-item-common"
import { TimelineRail } from "./timeline-rail"

interface Props {
  items: NewsItem[]
  markScale?: number
  scrollElement: HTMLDivElement | null
  times: readonly number[]
}
function getItemKey(item: NewsItem): string {
  return item.url
}
export function Timeline(props: Props) {
  const gradientId = createUniqueId().replace(/:/g, "")
  const timeLabels = useRelativeTimes(() => props.times)
  const renderItem = (item: Accessor<NewsItem>, index: Accessor<number>) => {
    const timeLabel = createMemo(() => timeLabels()[index()])
    const showTimeLabel = createMemo(() => index() === 0 || timeLabel() !== timeLabels()[index() - 1])
    return (
      <div class={cn("relative min-w-0 pb-2", index() === props.items.length - 1 && "pb-0")}>
        <TimelineRail gradientId={gradientId} index={index()} showLabel={showTimeLabel()} />
        <NewsItemLink item={item()} markScale={props.markScale} previewItems={props.items} previewIndex={index()} class="flex min-w-0 rounded-xl transition-colors outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-theme-400">
          <div class="w-5 shrink-0" aria-hidden="true" />
          <div class="min-w-0 flex flex-1 flex-col">
            {showTimeLabel() && (
              <div class="-ml-4 mb-2 mt-1">
                <span class="inline-flex rounded-3xl bg-muted p-1 text-xs leading-none opacity-80">
                  {timeLabel()}
                </span>
              </div>
            )}
            <NewsItemSummary item={item()} markScale={props.markScale} />
          </div>
        </NewsItemLink>
      </div>
    )
  }
  return (<VirtualList items={props.items} getItemKey={getItemKey} preserveScrollPosition scrollElement={props.scrollElement} class="relative z-0" renderItem={renderItem} />)
}
