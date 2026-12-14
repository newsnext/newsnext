import type { createPreviewEntryResolver } from "@/lib/preview/preview-entry"

/** Directly address the displayed snapshot; never search or enumerate History. */
export function resolveWidgetPreview(queries: Record<string, unknown>, target: { query: string, index: number, url: string }, resolveEntry: ReturnType<typeof createPreviewEntryResolver>) {
  if (!Object.hasOwn(queries, target.query)) return
  const query = queries[target.query]
  if (!isRecord(query) || !Array.isArray(query.items)) return
  const entry: unknown = query.items[target.index]
  if (!isRecord(entry) || !isRecord(entry.value) || typeof entry.value.url !== "string") return
  try {
    const url = new URL(entry.value.url)
    if (!["http:", "https:"].includes(url.protocol) || url.href !== target.url) return
  } catch {
    return
  }
  return resolveEntry(entry)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
