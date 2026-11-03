import { isAppHref } from "../app-link"

export const RSS_FEED_ID = "rss:feed"
const RSS_SUBSCRIPTION_QUERY_KEYS = ["feed", "add_feed", "url_rss", "feed_url"] as const
export type RssSubscription = { feedUrl: string } | { message: string }

export function readRssSubscription(href: string): RssSubscription | undefined {
  if (!isAppHref(href)) return
  const { search } = new URL(href, "https://newsnext.invalid")
  const query = search.slice(1)
  const params = new URLSearchParams(query.startsWith("/") ? query.slice(query.indexOf("?") + 1) : query)
  let value: string | undefined
  for (const key of RSS_SUBSCRIPTION_QUERY_KEYS) {
    if (params.has(key)) value ??= ""
    const candidate = params.get(key)?.trim()
    if (candidate) {
      value = candidate
      break
    }
  }
  if (value === undefined) return
  if (!value) return { message: "No RSS feed URL was provided." }
  try {
    const url = new URL(value)
    if (!["http:", "https:"].includes(url.protocol)) return { message: "The RSS feed URL must use HTTP or HTTPS." }
    if (value.length > 8192 || url.username || url.password) return { message: "The RSS feed URL is invalid." }
    return { feedUrl: url.href }
  } catch {
    return { message: "The RSS feed URL is invalid." }
  }
}
