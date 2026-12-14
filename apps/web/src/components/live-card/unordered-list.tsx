import type { NewsItem } from "@/types/feed"
import { getNewsItemKey } from "@newsnext/sdk/models"
import { VirtualList } from "@newsnext/ui/components/virtual-list"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo } from "solid-js"
import { RelativeTime } from "@/hooks/use-relative-time"
import { NewsItemLink, NewsItemSummary } from "./news-item-row"

interface Props {
  items: NewsItem[]
  scrollElement: HTMLDivElement | null
}
export function UnorderedList(props: Props) {
  return (
    <VirtualList
      getItemKey={getNewsItemKey}
      flowRows
      items={props.items}
      scrollElement={props.scrollElement}
      estimateSize={60}
      renderItem={(item, index) => {
        const time = createMemo(() => item().publishedAt)
        const annotationSuffix = createMemo(() => time() === undefined ? undefined : <RelativeTime date={time()!} />)
        return (
          <div class={cn("pb-2", index() === props.items.length - 1 && "pb-0")}>
            <NewsItemLink item={item()} annotationSuffix={annotationSuffix()} previewItems={props.items} previewIndex={index()} showPreviewTime class="flex items-center gap-2 rounded-xl transition-[background-color] outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-theme-400">
              <span class="flex min-h-6 w-6 shrink-0 self-stretch items-center justify-center" aria-hidden="true">
                <span class="size-1.5 rounded-full bg-current opacity-40" />
              </span>
              <NewsItemSummary item={item()} annotationSuffix={annotationSuffix()} />
            </NewsItemLink>
          </div>
        )
      }}
    />
  )
}
