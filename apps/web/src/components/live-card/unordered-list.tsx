import type { CardRow } from "@/lib/feed/item-layout"
import { getCardRowKey } from "@/lib/feed/item-layout"
import { VirtualList } from "@newsnext/ui/components/virtual-list"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo } from "solid-js"
import { RelativeTime } from "@/hooks/use-relative-time"
import { NewsItemLink, NewsItemSummary } from "./news-item-row"

interface Props {
  items: CardRow[]
  scrollElement: HTMLDivElement | null
}
export function UnorderedList(props: Props) {
  return (
    <VirtualList
      getItemKey={getCardRowKey}
      flowRows
      items={props.items}
      scrollElement={props.scrollElement}
      estimateSize={60}
      renderItem={(item, index) => {
        const time = createMemo(() => item().value.publishedAt)
        const annotationSuffix = createMemo(() => time() === undefined ? undefined : <RelativeTime date={time()!} />)
        return (
          <div class={cn("pb-(--inset-panel)", index() === props.items.length - 1 && "pb-0")}>
            <NewsItemLink row={item()} annotationSuffix={annotationSuffix()} previewItems={props.items} previewIndex={index()} showPreviewTime class="items-center gap-2">
              <span class="flex min-h-6 w-6 shrink-0 self-stretch items-center justify-center" aria-hidden="true">
                <span class="size-1.5 rounded-full bg-current opacity-40" />
              </span>
              <NewsItemSummary item={item().value} annotationSuffix={annotationSuffix()} />
            </NewsItemLink>
          </div>
        )
      }}
    />
  )
}
