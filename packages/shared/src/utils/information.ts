import type { FeedEntity, FeedInfo } from "../typings/items"
import type { FeedTextPart } from "../typings/text"

/** Identity is explicit; labels and picture URLs never establish entity equality. */
export function feedEntityIdentity(entity: Partial<FeedEntity>): string | undefined {
  return entity.id ? `id:${entity.id}` : entity.url ? `url:${entity.url}` : undefined
}

export function feedEntityPart(entity: FeedEntity): FeedTextPart {
  return { text: entity.name, entity, icon: entity.icon, home: entity.url }
}

export function feedInfoParts(info: FeedInfo | undefined): FeedTextPart[] {
  return Object.entries(info ?? {}).flatMap(([key, entry]): FeedTextPart[] => {
    if (Array.isArray(entry)) return entry.map(feedEntityPart)
    if (typeof entry !== "object") return [{ key, value: entry, text: String(entry) }]
    if ("name" in entry) return [feedEntityPart(entry)]
    if (entry.hidden) return []
    return [{ key, value: entry.value, text: entry.text ?? String(entry.value) }]
  })
}
