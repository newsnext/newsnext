import type { CardEntry } from "@/lib/feed/item-layout"
import { validateNewsItems } from "@newsnext/source-engine/loaders/result"

/** The daemon wraps the selected live-card page before applying block rules. */
export function parseWidgetItems(value: unknown): CardEntry[] {
  if (!value || typeof value !== "object" || !("items" in value) || !Array.isArray(value.items)) {
    throw new Error("Widget query must return an items array")
  }
  if (value.items.length > 500)
    throw new Error("Widget query must contain at most 500 items")
  const entries = value.items.map((row: unknown, index) => {
    if (!row || typeof row !== "object" || !("position" in row) || typeof row.position !== "number" || !Number.isSafeInteger(row.position) || row.position < 1)
      throw new Error(`items[${index}].position must be a positive integer`)
    if (!("value" in row)) throw new Error(`items[${index}].value is required`)
    return {
      position: row.position,
      value: row.value,
      cardId: "cardId" in row && typeof row.cardId === "string" ? row.cardId : undefined,
      feedId: "feedId" in row && typeof row.feedId === "string" ? row.feedId : undefined,
      metadata: "metadata" in row ? row.metadata : undefined,
    }
  })
  const items = validateNewsItems(entries.map(entry => entry.value))
  return entries.map((entry, index) => ({ ...entry, value: items[index]! }))
}
