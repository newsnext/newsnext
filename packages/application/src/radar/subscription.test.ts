import { describe, expect, it } from "vitest"
import { readRssSubscription } from "./subscription"

describe("readRssSubscription", () => {
  it.each([
    "/?feed=https%3A%2F%2Fexample.com%2Ffeed.xml%3Fformat%3Drss",
    "/board/example?add_feed=https%3A%2F%2Fexample.com%2Ffeed.xml%3Fformat%3Drss",
    "/?/?add_feed=https%3A%2F%2Fexample.com%2Ffeed.xml%3Fformat%3Drss",
    "/?/i/?c=feed&a=add&url_rss=https%3A%2F%2Fexample.com%2Ffeed.xml%3Fformat%3Drss",
    "/?/public.php?op=bookmarklets--subscribe&feed_url=https%3A%2F%2Fexample.com%2Ffeed.xml%3Fformat%3Drss",
  ])("reads a subscription from %s", (href) => {
    expect(readRssSubscription(href)).toEqual({ feedUrl: "https://example.com/feed.xml?format=rss" })
  })

  it("leaves ordinary navigation and external routes alone", () => {
    expect(readRssSubscription("/board/example?layer=next")).toBeUndefined()
    expect(readRssSubscription("/")).toBeUndefined()
    expect(readRssSubscription("https://example.com/?feed=https://example.com/rss")).toBeUndefined()
  })

  it("preserves semicolons in a feed URL", () => {
    expect(readRssSubscription("/?feed=https://example.com/rss;format=full"))
      .toEqual({ feedUrl: "https://example.com/rss;format=full" })
  })

  it.each([
    ["", "No RSS feed URL was provided."],
    ["not-a-url", "The RSS feed URL is invalid."],
    ["file:///tmp/feed.xml", "The RSS feed URL must use HTTP or HTTPS."],
    ["https://user:password@example.com/rss", "The RSS feed URL is invalid."],
    [`https://example.com/${"x".repeat(8192)}`, "The RSS feed URL is invalid."],
  ])("reports invalid feed input", (feedUrl, message) => {
    expect(readRssSubscription(`/?feed=${encodeURIComponent(feedUrl)}`)).toEqual({ message })
  })
})
