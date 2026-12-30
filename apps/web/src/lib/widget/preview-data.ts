import type { PreviewRecord } from "@/lib/preview/preview-entry"
import { validateNewsItem } from "@newsnext/source-engine/loaders/result"

const records = new WeakMap<object, PreviewRecord>()

/** The frame sends only a reference. Read and validate that exact snapshot entry. */
export function resolveWidgetPreview(data: unknown, target: { path: string[], url: string }) {
  let entry = data
  for (const key of target.path) {
    if (!entry || typeof entry !== "object" || !Object.hasOwn(entry, key)) return
    entry = (entry as Record<string, unknown>)[key]
  }
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return
  const row = entry as Record<string, unknown>
  const item = "value" in row ? row.value : row
  if (!item || typeof item !== "object" || !("url" in item) || typeof item.url !== "string") return
  if (item.url !== target.url && URL.parse(item.url)?.href !== target.url) return
  const cached = records.get(entry)
  if (cached) return cached
  try {
    const record: PreviewRecord = {
      value: validateNewsItem(item),
      feedId: typeof row.feedId === "string" ? row.feedId : undefined,
      browserConnectionId: typeof row.browserConnectionId === "string" ? row.browserConnectionId : undefined,
      metadata: row.metadata,
    }
    records.set(entry, record)
    return record
  } catch {
    return undefined
  }
}
