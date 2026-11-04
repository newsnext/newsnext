import { isAppHref } from "../app-link"

export const RSS_FEED_ID = "rss:feed"
export type RssSubscription = { feedUrl: string } | { message: string }

export function readRssSubscription(href: string): RssSubscription | undefined {
  if (!isAppHref(href)) return
  const { pathname, search } = new URL(href, "https://newsnext.invalid")
  const rssEntry = pathname === "/rss" || pathname === "/rss/"
  if (!rssEntry && pathname !== "/") return
  const params = new URLSearchParams(search.startsWith("?/?") ? search.slice(3) : search.slice(1))
  if (!rssEntry && !params.has("add_feed")) return
  const value = params.get("add_feed")?.trim()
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
