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
export function createCardPresentation(options: {
  card: CardIdentity
  item?: NewsItem
  view?: "card" | "detail"
  headerPictures?: readonly string[]
  itemPictures?: readonly string[]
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
    title: headerTitle,
    icon: detailEntity ? detailEntity.entity?.icon : options.card.icon,
    badge: detailEntity || options.card.badge === options.card.icon ? undefined : options.card.badge,
  }
  const pictures = new Map<string, {
    loaded: boolean
    owner?: string
  }>()
  for (const src of [header.icon, header.badge]) {
    if (!src)
      continue
    const owner = headerTitle.find(part => typeof part !== "string" && part.icon === src)
    pictures.set(src, { loaded: (detailEntity ? options.itemPictures ?? [] : options.headerPictures ?? []).includes(src), owner: typeof owner === "object" ? feedEntityIdentity(owner) : undefined })
  }
  let icon: SemanticPicture | undefined
  const annotation: InformationPart[] = []
  for (const fact of facts) {
    if (fact === detailEntity)
      continue
    const key = identity(fact)
    if (key && represented.has(key))
      continue
    if (key)
      represented.add(key)
    let covered = false
    const picture = fact.entity?.icon
    if (picture) {
      let shown = pictures.get(picture)
      if (!shown && !icon) {
        icon = { src: picture, label: fact.text }
        shown = { loaded: (options.itemPictures ?? []).includes(picture), owner: key }
        pictures.set(picture, shown)
        // The allocated image represents this exact entity even without a public identity.
        covered = shown.loaded
      } else if (key && shown?.owner === key) {
        covered = shown.loaded
      }
    }
    if (!covered && fact.text.trim())
      annotation.push(fact)
  }
  const thumbnail = options.item?.content?.thumbnail
  if (!icon && thumbnail && !pictures.has(thumbnail))
    icon = { src: thumbnail }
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
