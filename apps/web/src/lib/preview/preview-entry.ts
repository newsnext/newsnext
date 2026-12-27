import type { FeedMetadata, NewsItem } from "@newsnext/sdk/models"
import { validateNewsItems } from "@newsnext/source-engine/loaders/result"

export interface PreviewRecord {
  item: NewsItem
  metadata?: FeedMetadata
  feedId?: string
  browserConnectionId?: string
}

/** One normalization contract for every preview entry, owned by the global host. */
export function createPreviewEntryResolver() {
  const cache = new WeakMap<object, PreviewRecord | null>()
  return (entry: unknown): PreviewRecord | undefined => {
    if (!isRecord(entry)) return
    if (cache.has(entry)) return cache.get(entry) ?? undefined
    try {
      const item = validateNewsItems(["value" in entry ? entry.value : entry])[0]!
      // Metadata is optional; validate its presentation fields through the same
      // item contract rather than trusting frame-supplied display objects.
      const metadata = isRecord(entry.metadata) ? entry.metadata : undefined
      const identity = metadata
        ? validateNewsItems([{
          title: metadata.title ?? item.title,
          url: item.url,
          info: metadata.info,
        }])[0]!
        : undefined
      const record: PreviewRecord = {
        item,
        browserConnectionId: typeof entry.browserConnectionId === "string" ? entry.browserConnectionId : undefined,
        feedId: typeof entry.feedId === "string" ? entry.feedId : undefined,
        metadata: metadata && identity
          ? {
              title: identity.title,
              info: identity.info,
              id: typeof metadata.id === "string" ? metadata.id : undefined,
              url: typeof metadata.url === "string" ? metadata.url : undefined,
              icon: typeof metadata.icon === "string" ? metadata.icon : undefined,
            }
          : undefined,
      }
      cache.set(entry, record)
      return record
    } catch {
      cache.set(entry, null)
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
