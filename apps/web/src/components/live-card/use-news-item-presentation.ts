import type { CardIdentity } from "@/lib/card-presentation"
import type { NewsItem } from "@/typings/feed"
import { useLoadedPictures } from "@/hooks/use-loaded-pictures"
import { createCardPresentation } from "@/lib/card-presentation"
import { infoParts } from "@/lib/feed-information"

export function useNewsItemPresentation(item: NewsItem, card: (CardIdentity & { loadedPictures?: readonly string[] }) = { title: [] }, view: "card" | "detail" = "card") {
  const header = useLoadedPictures(view === "detail" ? [card.icon, card.badge] : [])
  const inline = useLoadedPictures([...infoParts(item.info).map(part => part.entity?.icon), item.content?.thumbnail])
  return {
    ...createCardPresentation({ card, item, view, headerPictures: view === "detail" ? header.pictures : card.loadedPictures, itemPictures: inline.pictures }),
    onImageStatusChange: inline.onImageStatusChange,
    onHeaderImageStatusChange: (feed: string, loaded: boolean) => {
      header.onImageStatusChange(feed, loaded)
      inline.onImageStatusChange(feed, loaded)
    },
  }
}
