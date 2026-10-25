import type { FeedEntity, FeedMetadata, FeedTitle } from "@newsnext/sdk/models"
import type { InformationPart } from "./feed-information"
import type { NewsItem, SemanticPicture } from "@/typings/feed"

import { feedEntityIdentity, feedText } from "@newsnext/sdk/models"
import { infoParts } from "./feed-information"

export interface CardIdentity {
  title: FeedTitle
  collection?: FeedMetadata
  icon?: string
  badge?: string
}

function identity(part: InformationPart): string | undefined {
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
  const facts = infoParts(item?.info)
  const detailEntity = view === "detail" ? facts.find(part => part.entity) : undefined
  const headerTitle = detailEntity ? [detailEntity.entity!] : card.title
  const titleEntities = [...headerTitle, ...(item?.title ?? [])].filter((part): part is FeedEntity => typeof part !== "string")
  const represented = new Set(titleEntities.map(feedEntityIdentity).filter(Boolean))
  if (view === "card" && card.collection) {
    const collectionIdentity = feedEntityIdentity(card.collection)
    if (collectionIdentity) represented.add(collectionIdentity)
  }
  const header = {
    name: feedText(headerTitle),
    title: headerTitle,
    icon: detailEntity ? detailEntity.entity?.icon : card.icon,
    badge: detailEntity || card.badge === card.icon ? undefined : card.badge,
  }
  const pictures = new Map<string, { loaded: boolean, owner?: string }>()
  for (const src of [header.icon, header.badge]) {
    if (!src) continue
    const owner = headerTitle.find(part => typeof part !== "string" && part.icon === src)
    pictures.set(src, { loaded: (detailEntity ? itemPictures : headerPictures).includes(src), owner: typeof owner === "object" ? feedEntityIdentity(owner) : undefined })
  }
  let icon: SemanticPicture | undefined
  const annotation: InformationPart[] = []
  for (const fact of facts) {
    if (fact === detailEntity) continue
    const key = identity(fact)
    if (key && represented.has(key)) continue
    if (key) represented.add(key)
    let covered = false
    const picture = fact.entity?.icon
    if (picture) {
      let shown = pictures.get(picture)
      if (!shown && !icon) {
        icon = { src: picture, label: fact.text }
        shown = { loaded: itemPictures.includes(picture), owner: key }
        pictures.set(picture, shown)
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
  return { header, title: feedText(item?.title), icon, annotation, mark: item?.mark, stats: item?.stats, publishedAt: item?.publishedAt, content: item?.content }
}
