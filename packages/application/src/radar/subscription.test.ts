import { describe, expect, it } from "bun:test"
import { readRssSubscription } from "./subscription"

describe("readRssSubscription", () => {
  it.each([
    "/rss?add_feed=https%3A%2F%2Fexample.com%2Ffeed.xml%3Fformat%3Drss",
    "/rss/?add_feed=https%3A%2F%2Fexample.com%2Ffeed.xml%3Fformat%3Drss",
    "/?add_feed=https%3A%2F%2Fexample.com%2Ffeed.xml%3Fformat%3Drss",
    "/?/?add_feed=https%3A%2F%2Fexample.com%2Ffeed.xml%3Fformat%3Drss",
  ])("reads a subscription from %s", (href) => {
    expect(readRssSubscription(href)).toEqual({ feedUrl: "https://example.com/feed.xml?format=rss" })
  })

  it("leaves ordinary navigation and external routes alone", () => {
    expect(readRssSubscription("/board/example?layer=next")).toBeUndefined()
    expect(readRssSubscription("/")).toBeUndefined()
    expect(readRssSubscription("/?url=https://example.com/rss")).toBeUndefined()
    expect(readRssSubscription("/board/example?add_feed=https://example.com/rss")).toBeUndefined()
    expect(readRssSubscription("https://example.com/?add_feed=https://example.com/rss")).toBeUndefined()
    for (const key of ["feed", "url_rss", "feed_url"]) {
      expect(readRssSubscription(`/?${key}=https://example.com/rss`)).toBeUndefined()
    }
  })

  it("retains encoded feed query values and fragments through the RSS entry", () => {
    const feedUrl = "https://example.com/rss?key=a%2Fb&limit=20#latest"
    expect(readRssSubscription(`/rss?add_feed=${encodeURIComponent(feedUrl)}`)).toEqual({ feedUrl })
    expect(readRssSubscription("/rss")).toEqual({ message: "No RSS feed URL was provided." })
    expect(readRssSubscription("/rss?url=https://example.com/rss")).toEqual({ message: "No RSS feed URL was provided." })
  })

  it("preserves semicolons in a feed URL", () => {
    expect(readRssSubscription("/rss?add_feed=https://example.com/rss;format=full"))
      .toEqual({ feedUrl: "https://example.com/rss;format=full" })
  })

  it.each([
    ["", "No RSS feed URL was provided."],
    ["not-a-url", "The RSS feed URL is invalid."],
    ["file:///tmp/feed.xml", "The RSS feed URL must use HTTP or HTTPS."],
    ["https://user:password@example.com/rss", "The RSS feed URL is invalid."],
    [`https://example.com/${"x".repeat(8192)}`, "The RSS feed URL is invalid."],
  ])("reports invalid feed input", (feedUrl, message) => {
    expect(readRssSubscription(`/?/?add_feed=${encodeURIComponent(feedUrl)}`)).toEqual({ message })
    expect(readRssSubscription(`/rss?add_feed=${encodeURIComponent(feedUrl)}`)).toEqual({ message })
  })
})
