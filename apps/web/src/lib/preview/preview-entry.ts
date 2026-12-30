import type { FeedTitle } from "@newsnext/sdk/models"
import type { CardRow } from "@/lib/feed/item-layout"

// Native rows already contain a normalized NewsItem. Widget metadata is
// optional and only needed once a preview actually becomes visible.
export type PreviewRecord = Pick<CardRow, "value" | "metadata" | "feedId" | "browserConnectionId">

function previewTitle(value: unknown): FeedTitle | undefined {
  if (typeof value === "string") return value.trim() ? [value] : undefined
  if (!Array.isArray(value)) return
  let hasText = false
  for (const part of value) {
    if (typeof part === "string") {
      hasText ||= Boolean(part.trim())
      continue
    }
    if (typeof part?.name !== "string"
      || (part.id !== undefined && typeof part.id !== "string")
      || (part.url !== undefined && typeof part.url !== "string")
      || (part.icon !== undefined && typeof part.icon !== "string")) return
    hasText ||= Boolean(part.name.trim())
  }
  return hasText ? value : undefined
}

// History supplies LiveCard overrides. Custom Widgets can supply their own fields.
export function previewMetadata(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return
  const title = "title" in value ? previewTitle(value.title) : undefined
  const icon = "icon" in value && typeof value.icon === "string" ? value.icon.trim() || undefined : undefined
  return title || icon ? { title, icon } : undefined
}
