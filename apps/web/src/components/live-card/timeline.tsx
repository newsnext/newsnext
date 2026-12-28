import type { Accessor } from "solid-js"
import type { CardRow } from "@/lib/feed/item-layout"
import { getCardRowKey } from "@/lib/feed/item-layout"
import { VirtualList } from "@newsnext/ui/components/virtual-list"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo } from "solid-js"
import { useRelativeTimes } from "@/hooks/use-relative-time"
import { persistedSettings } from "@/store/settings"
import { NewsItemLink, NewsItemSummary } from "./news-item-row"
import { TimelineRail } from "./timeline-rail"

interface Props {
  items: CardRow[]
  scrollElement: HTMLDivElement | null
}
export function Timeline(props: Props) {
  const scrollAnchoring = () => persistedSettings().appearance.timelineScrollAnchoring
  const times = createMemo(() => props.items.map(row => row.value.publishedAt))
  const timeLabels = useRelativeTimes(times)
  const renderItem = (item: Accessor<CardRow>, index: Accessor<number>) => {
    const timeLabel = createMemo(() => timeLabels()[index()])
    const showTimeLabel = createMemo(() => !!timeLabel() && (index() === 0 || timeLabel() !== timeLabels()[index() - 1]))
    return (
      <div class={cn("relative min-w-0 pb-(--inset-panel)", index() === props.items.length - 1 && "pb-0")}>
        <TimelineRail showLabel={showTimeLabel()} />
        <NewsItemLink row={item()} previewItems={props.items} previewIndex={index()}>
          <div class="w-5 shrink-0" aria-hidden="true" />
          <div class="min-w-0 flex flex-1 flex-col">
            {showTimeLabel() && (
              <div class="-ml-4 mb-2 mt-1">
                <span class="inline-flex rounded-full bg-muted p-1 text-xs leading-none opacity-80">
                  {timeLabel()}
                </span>
              </div>
            )}
            <NewsItemSummary item={item().value} />
          </div>
        </NewsItemLink>
      </div>
    )
  }
  return (
    <VirtualList
      items={props.items}
      getItemKey={getCardRowKey}
      flowRows
      preserveScrollPosition={scrollAnchoring()}
      scrollElement={props.scrollElement}
      class={cn("relative z-0", !scrollAnchoring() && "[overflow-anchor:none]")}
      renderItem={renderItem}
    />
  )
}
