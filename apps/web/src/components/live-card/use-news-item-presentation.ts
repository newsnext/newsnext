import type { Accessor } from "solid-js"
import type { CardIdentity } from "@/lib/card-presentation"
import type { NewsItem } from "@/typings/feed"
import { createMemo } from "solid-js"
import { useLoadedPictures } from "@/hooks/use-loaded-pictures"
import { createCardPresentation } from "@/lib/card-presentation"
import { infoParts } from "@/lib/feed-information"

export function useNewsItemPresentation(item: Accessor<NewsItem>, card: Accessor<(CardIdentity & {
  loadedPictures?: readonly string[]
})> = () => ({ title: [] }), view: "card" | "detail" = "card") {
  const header = useLoadedPictures(() => view === "detail" ? [card().icon, card().badge] : [])
  const inline = useLoadedPictures(() => [...infoParts(item().info).map(part => part.entity?.icon), item().content?.thumbnail])
  const presentation = createMemo(() => createCardPresentation({ card: card(), item: item(), view, headerPictures: view === "detail" ? header.pictures : card().loadedPictures, itemPictures: inline.pictures }))
  return {
    get header() {
      return presentation().header
    },
    get title() {
      return presentation().title
    },
    get icon() {
      return presentation().icon
    },
    get annotation() {
      return presentation().annotation
    },
    get mark() {
      return presentation().mark
    },
    get stats() {
      return presentation().stats
    },
    get publishedAt() {
      return presentation().publishedAt
    },
    get content() {
      return presentation().content
    },
    get onImageStatusChange() {
      return inline.onImageStatusChange
    },
    onHeaderImageStatusChange: (feed: string, loaded: boolean) => {
      header.onImageStatusChange(feed, loaded)
      inline.onImageStatusChange(feed, loaded)
    },
  }
}
