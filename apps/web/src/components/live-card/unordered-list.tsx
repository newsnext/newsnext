import type { NewsItem } from "@/typings/feed"
import { VirtualList } from "@newsnext/ui/components/virtual-list"
import { createMemo } from "solid-js"
import { RelativeTime } from "@/hooks/useRelativeTime"
import { NewsItemLink, NewsItemSummary } from "./news-item-common"

interface Props {
  items: NewsItem[]
  markScale?: number
  scrollElement: HTMLDivElement | null
}
export function UnorderedList(props: Props) {
  return (
    <VirtualList
      getItemKey={item => item.url}
      items={props.items}
      scrollElement={props.scrollElement}
      estimateSize={60}
      itemClassName="pb-2 last:pb-0"
      renderItem={(item, index) => {
        const time = createMemo(() => item().publishedAt)
        const annotationSuffix = createMemo(() => time() === undefined ? undefined : <RelativeTime date={time()!} />)
        return (
          <NewsItemLink item={item()} annotationSuffix={annotationSuffix()} markScale={props.markScale} previewItems={props.items} previewIndex={index()} showPreviewTime class="flex items-center gap-2 rounded-xl transition-colors outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-theme-400">
            <span class="flex min-h-6 w-6 shrink-0 self-stretch items-center justify-center" aria-hidden="true">
              <span class="size-1.5 rounded-full bg-current opacity-40" />
            </span>
            <NewsItemSummary item={item()} annotationSuffix={annotationSuffix()} markScale={props.markScale} />
          </NewsItemLink>
        )
      }}
    />
  )
}
