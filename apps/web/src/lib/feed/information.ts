import type { FeedEntity, FeedInfo, FeedInfoValue } from "@newsnext/sdk/models"
/** Text, image and identity allocated within one view. Never collected or stored. */
export interface InformationPart {
  entity?: FeedEntity
  text: string
  key?: string
  value?: FeedInfoValue
}
function entityParts(entity: FeedEntity | null | undefined): InformationPart[] {
  if (typeof entity?.name !== "string" || !entity.name.trim())
    return []
  return [{
    text: entity.name,
    entity,
  }]
}
function isInformationValue(value: unknown): value is FeedInfoValue {
  return typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))
}
export function informationText(parts: readonly InformationPart[] | undefined): string {
  return (parts ?? []).map(part => part.text.trim()).filter(Boolean).join(" · ")
}
export function infoParts(info: FeedInfo | undefined): InformationPart[] {
  return Object.entries(info ?? {}).flatMap(([key, entry]): InformationPart[] => {
    if (entry === null || entry === undefined)
      return []
    if (Array.isArray(entry))
      return entry.flatMap(entityParts)
    if (typeof entry !== "object")
      return isInformationValue(entry) ? [{ key, value: entry, text: String(entry) }] : []
    if ("name" in entry)
      return entityParts(entry)
    if (entry.hidden || !isInformationValue(entry.value))
      return []
    return [{ key, value: entry.value, text: typeof entry.text === "string" ? entry.text : String(entry.value) }]
  })
}
