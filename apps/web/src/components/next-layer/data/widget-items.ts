import type { WidgetDataResult } from "@newsnext/sdk/runtime"
import type { CardEntry } from "@/lib/feed/item-layout"

export function widgetItems(result: WidgetDataResult, query = ""): CardEntry[] | Promise<CardEntry[]> {
  const data: unknown = result.data
  const value = query ? (data as Record<string, unknown> | null)?.[query] : data
  // Samples and snapshots retained across a change of view can contain arbitrary data.
  if (result.liveCardQuery === query) return (value as { items: CardEntry[] }).items
  return parseWidgetItems(value)
}

export async function parseWidgetItems(value: unknown): Promise<CardEntry[]> {
  if (!value || typeof value !== "object" || !("items" in value) || !Array.isArray(value.items)) {
    throw new Error("Widget query must return an items array")
  }
  const { items } = value
  if (items.length > 500)
    throw new Error("Widget query must contain at most 500 items")
  if (!items.length) return []
  const { validateNewsItem } = await import("@newsnext/source-engine/loaders/result")
  return items.map((row: unknown, index) => {
    if (!row || typeof row !== "object" || !("position" in row) || typeof row.position !== "number" || !Number.isSafeInteger(row.position) || row.position < 1)
      throw new Error(`items[${index}].position must be a positive integer`)
    if (!("value" in row)) throw new Error(`items[${index}].value is required`)
    return {
      position: row.position,
      value: validateNewsItem(row.value, index),
      cardId: "cardId" in row && typeof row.cardId === "string" ? row.cardId : undefined,
      feedId: "feedId" in row && typeof row.feedId === "string" ? row.feedId : undefined,
      metadata: "metadata" in row ? row.metadata : undefined,
    }
  })
}
