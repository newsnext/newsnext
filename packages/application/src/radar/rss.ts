import type { FeedDescriptor, ResolvedRadarSuggestion } from "@newsnext/sdk/models"

export const RSS_FEED_ID = "rss:feed"

export interface DiscoveredRssFeed {
  url: string
  title?: string
  icon?: string
}

export function normalizeRssUrl(value: string, base?: string): string | undefined {
  try {
    if (value.length > 8192) return
    const url = new URL(value.replace(/^feed:\/\//i, "https://").replace(/^feed:/i, ""), base)
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return
    url.hash = ""
    return url.href
  } catch {
    return undefined
  }
}

export function createRssRadarSuggestions(feed: FeedDescriptor | undefined, pageUrl: string, candidates: readonly DiscoveredRssFeed[]): ResolvedRadarSuggestion[] {
  if (!feed) return []
  const suggestions = new Map<string, ResolvedRadarSuggestion>()
  for (const candidate of candidates.slice(0, 100)) {
    const url = normalizeRssUrl(candidate.url, pageUrl)
    if (!url || suggestions.has(url)) continue
    const icon = candidate.icon ? normalizeRssUrl(candidate.icon, pageUrl) : undefined
    suggestions.set(url, {
      id: `rss:${url}`,
      ruleId: "rss-discovery",
      kind: "rss",
      feedId: feed.id,
      feed,
      patch: {
        params: { url },
        metadata: {
          url: pageUrl,
          ...(candidate.title?.trim() ? { title: [candidate.title.trim().slice(0, 500)] } : {}),
          ...(icon ? { icon } : {}),
        },
      },
    })
  }
  return [...suggestions.values()]
}
