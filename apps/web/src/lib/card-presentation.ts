import type { FeedTextPart } from "@newsnext/sdk/models"
import type { NewsItem, SemanticPicture } from "@/typings/feed"
import { feedEntityIdentity, feedInfoParts, feedText, feedTextParts } from "@newsnext/sdk/models"

export interface CardIdentity {
  name: string
  titleParts?: FeedTextPart[]
  icon?: string
  badge?: string
}

function identity(part: FeedTextPart): string | undefined {
  return part.entity ? feedEntityIdentity(part.entity) : part.key === undefined ? undefined : JSON.stringify([part.key, part.value])
}

/** Allocate whole entities and values once within the current view. No Feed-specific roles. */
export function createCardPresentation({ card, item, view = "card", headerPictures = [], itemPictures = [] }: {
  card: CardIdentity
  item?: NewsItem
  view?: "card" | "detail"
  headerPictures?: readonly string[]
  itemPictures?: readonly string[]
}) {
  const facts = feedInfoParts(item?.info)
  const detailEntity = view === "detail" ? facts.find(part => part.entity) : undefined
  const titleParts = detailEntity ? [detailEntity] : feedTextParts(card.titleParts?.length ? card.titleParts : card.name)
  const represented = new Set(titleParts.map(identity).filter(Boolean))
  const header = {
    name: feedText(titleParts) || card.name,
    titleParts,
    icon: detailEntity ? detailEntity.icon : card.icon,
    badge: detailEntity || card.badge === card.icon ? undefined : card.badge,
  }
  const pictures = new Map<string, { loaded: boolean, owner?: string }>()
  for (const src of [header.icon, header.badge]) {
    if (src) pictures.set(src, { loaded: (detailEntity ? itemPictures : headerPictures).includes(src), owner: identity(titleParts.find(part => part.icon === src) ?? { text: "" }) })
  }
  let icon: SemanticPicture | undefined
  const annotation: FeedTextPart[] = []
  for (const fact of facts) {
    if (fact === detailEntity) continue
    const key = identity(fact)
    if (key && represented.has(key)) continue
    if (key) represented.add(key)
    let covered = false
    if (fact.entity && fact.icon) {
      let shown = pictures.get(fact.icon)
      if (!shown && !icon) {
        icon = { src: fact.icon, label: fact.text }
        shown = { loaded: itemPictures.includes(fact.icon), owner: key }
        pictures.set(fact.icon, shown)
        // The allocated image represents this exact entity even without a public identity.
        covered = shown.loaded
      } else if (key && shown?.owner === key) {
        covered = shown.loaded
      }
    }
    if (!covered && fact.text.trim()) annotation.push(fact)
  }
  const thumbnail = item?.content?.thumbnail
  if (!icon && thumbnail && !pictures.has(thumbnail)) icon = { src: thumbnail }
  return { header, title: item?.title, icon, annotation, mark: item?.mark, stats: item?.stats, publishedAt: item?.publishedAt, content: item?.content }
}
