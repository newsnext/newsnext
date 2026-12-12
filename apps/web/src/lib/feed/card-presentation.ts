import type { FeedEntity, FeedMetadata, FeedTitle } from "@newsnext/sdk/models"
import type { InformationPart } from "./information"
import type { NewsItem, SemanticPicture } from "@/types/feed"
import { feedEntityIdentity, feedText } from "@newsnext/sdk/models"
import { infoParts } from "./information"

export interface CardIdentity {
  title: FeedTitle
  collection?: FeedMetadata
  icon?: string
  badge?: string
}
export interface InlinePicture extends SemanticPicture {
  kind: "entity" | "thumbnail"
}
function identity(part: InformationPart): string | undefined {
  return part.entity ? feedEntityIdentity(part.entity) : part.key === undefined ? undefined : JSON.stringify([part.key, part.value])
}
/** Allocate whole entities and values once within the current view. No Feed-specific roles. */
export function createCardPresentation(options: {
  card: CardIdentity
  item?: NewsItem
  view?: "card" | "detail"
}) {
  const facts = infoParts(options.item?.info)
  const detailEntity = (options.view ?? "card") === "detail" ? facts.find(part => part.entity) : undefined
  const headerTitle = detailEntity ? [detailEntity.entity!] : options.card.title
  const titleEntities = [...headerTitle, ...(options.item?.title ?? [])].filter((part): part is FeedEntity => typeof part !== "string")
  const represented = new Set(titleEntities.map(feedEntityIdentity).filter(Boolean))
  if ((options.view ?? "card") === "card" && options.card.collection) {
    const collectionIdentity = feedEntityIdentity(options.card.collection)
    if (collectionIdentity)
      represented.add(collectionIdentity)
  }
  const header = {
    name: feedText(headerTitle),
    icon: detailEntity ? detailEntity.entity?.icon : options.card.icon,
    badge: detailEntity || options.card.badge === options.card.icon ? undefined : options.card.badge,
  }
  const headerPictures = [header.icon, header.badge]
  let icon: InlinePicture | undefined
  const annotation: InformationPart[] = []
  for (const fact of facts) {
    if (fact === detailEntity)
      continue
    const key = identity(fact)
    if (key && represented.has(key))
      continue
    if (key)
      represented.add(key)
    const picture = fact.entity?.icon
    if (picture && !headerPictures.includes(picture) && !icon)
      icon = { kind: "entity", src: picture, label: fact.text }
    // Image loading must not change text, wrapping or the measured row height.
    if (fact.text.trim())
      annotation.push(fact)
  }
  const thumbnail = options.item?.content?.thumbnail
  if (!icon && thumbnail && !headerPictures.includes(thumbnail))
    icon = { kind: "thumbnail", src: thumbnail }
  return {
    header,
    get title() {
      return feedText(options.item?.title)
    },
    icon,
    annotation,
    get mark() {
      return options.item?.mark
    },
    get stats() {
      return options.item?.stats
    },
    get publishedAt() {
      return options.item?.publishedAt
    },
    get content() {
      return options.item?.content
    },
  }
}
