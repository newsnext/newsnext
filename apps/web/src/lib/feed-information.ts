import type { FeedEntity, FeedInfo, FeedInfoValue } from "@newsnext/sdk/models"
/** Text, image and identity allocated within one view. Never collected or stored. */
export interface InformationPart {
  entity?: FeedEntity
  text: string
  key?: string
  value?: FeedInfoValue
}
function entityPart(entity: FeedEntity): InformationPart {
  return {
    text: entity.name,
    entity,
  }
}
export function informationText(parts: readonly InformationPart[] | undefined): string {
  return (parts ?? []).map(part => part.text.trim()).filter(Boolean).join(" · ")
}
export function infoParts(info: FeedInfo | undefined): InformationPart[] {
  return Object.entries(info ?? {}).flatMap(([key, entry]): InformationPart[] => {
    if (Array.isArray(entry))
      return entry.map(entityPart)
    if (typeof entry !== "object")
      return [{ key, value: entry, text: String(entry) }]
    if ("name" in entry)
      return [entityPart(entry)]
    if (entry.hidden)
      return []
    return [{ key, value: entry.value, text: entry.text ?? String(entry.value) }]
  })
}
