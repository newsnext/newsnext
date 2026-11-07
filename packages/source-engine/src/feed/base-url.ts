import type { FeedMetadata, NewsItem } from "@newsnext/sdk/models"

export function parseFeedBaseUrl(value: string, location: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch (error) {
    throw new TypeError(`${location} must be an absolute HTTP(S) URL`, { cause: error })
  }

  if (
    !["http:", "https:"].includes(url.protocol)
    || !url.hostname
    || url.username
    || url.password
  ) {
    throw new TypeError(`${location} must be an absolute HTTP(S) URL without credentials`)
  }

  return url.href
}

export function resolveFeedUrl(value: string, baseUrl: string | undefined): string {
  return baseUrl === undefined ? value : new URL(value, baseUrl).href
}

export function resolveFeedMetadataUrls(
  metadata: FeedMetadata,
  baseUrl: string | undefined,
): FeedMetadata {
  if (baseUrl === undefined) return metadata

  const resolved = { ...metadata }
  if (metadata.title) {
    resolved.title = metadata.title.map(part => typeof part === "string"
      ? part
      : {
          ...part,
          ...(part.url ? { url: resolveFeedUrl(part.url, baseUrl) } : {}),
          ...(part.icon ? { icon: resolveFeedUrl(part.icon, baseUrl) } : {}),
        })
  }
  if (metadata.url !== undefined) resolved.url = resolveFeedUrl(metadata.url, baseUrl)
  if (metadata.icon !== undefined) resolved.icon = resolveFeedUrl(metadata.icon, baseUrl)
  Object.assign(resolved, resolveInformationUrls(metadata, baseUrl))
  return resolved
}

function resolveInformationUrls(information: Pick<NewsItem, "info">, baseUrl: string): Pick<NewsItem, "info"> {
  if (!information.info) return {}
  const resolve = (entry: import("@newsnext/sdk/models").FeedInfoEntry): import("@newsnext/sdk/models").FeedInfoEntry => {
    if (Array.isArray(entry)) return entry.map(entity => resolve(entity) as import("@newsnext/sdk/models").FeedEntity)
    if (typeof entry !== "object" || !("name" in entry)) return entry
    return { ...entry, ...(entry.icon ? { icon: resolveFeedUrl(entry.icon, baseUrl) } : {}), ...(entry.url ? { url: resolveFeedUrl(entry.url, baseUrl) } : {}) }
  }
  return { info: Object.fromEntries(Object.entries(information.info).map(([key, entry]) => [key, resolve(entry)])) }
}

export function resolveFeedQuery(value: string, query: Record<string, string | number | boolean | null | undefined> | undefined): string {
  if (query === undefined) return value
  const url = new URL(value)
  for (const [key, item] of Object.entries(query)) {
    if (item === undefined || item === null || item === "") url.searchParams.delete(key)
    else url.searchParams.set(key, String(item))
  }
  return url.href
}
