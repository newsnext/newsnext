import { describe, expect, it } from "vitest"
import {
  consumeExternalRssRadarOpenRequest,
  stageExternalRssRadarIntent,
} from "./external-rss"

describe("stageExternalRssRadarIntent", () => {
  it("stages a direct NewsNext feed intent and removes its query", () => {
    expect(stageExternalRssRadarIntent(
      "/board/example",
      "?feed=https%3A%2F%2Fexample.com%2Ffeed.xml?format=rss",
    )).toBe("/board/example?layer=now")
    expect(consumeExternalRssRadarOpenRequest()).toEqual({
      feedUrl: "https://example.com/feed.xml?format=rss",
    })
  })

  it("opens Now even when an RSS deeplink requests Next", () => {
    expect(stageExternalRssRadarIntent(
      "/board/example",
      "?feed=https%3A%2F%2Fexample.com%2Ffeed.xml&layer=next",
    )).toBe("/board/example?layer=now")
    expect(consumeExternalRssRadarOpenRequest()).toEqual({
      feedUrl: "https://example.com/feed.xml",
    })
  })

  it("opens the default Board's Now layer from the home page", () => {
    expect(stageExternalRssRadarIntent(
      "/",
      "?feed=https%3A%2F%2Fexample.com%2Ffeed.xml&layer=next",
    )).toBe("/?layer=now")
    consumeExternalRssRadarOpenRequest()
  })

  it("leaves ordinary navigation untouched", () => {
    expect(stageExternalRssRadarIntent("/board/example", "?layer=next")).toBeUndefined()
    expect(stageExternalRssRadarIntent("/", "")).toBeUndefined()
  })

  it("preserves unrelated query parameters while consuming feed input", () => {
    expect(stageExternalRssRadarIntent("/board/example", "?feed=https%3A%2F%2Fexample.com%2Ffeed.xml&settings=general"))
      .toBe("/board/example?settings=general&layer=now")
    consumeExternalRssRadarOpenRequest()
  })

  it.each([
    [
      "add_feed",
      "?/?add_feed=https%3A%2F%2Frsshub.rss3.workers.dev%2Fdedao%2Fknowledge",
    ],
    [
      "url_rss",
      "?/i/?c=feed&a=add&url_rss=https%3A%2F%2Frsshub.rss3.workers.dev%2Fdedao%2Fknowledge",
    ],
    [
      "feed_url",
      "?/public.php?op=bookmarklets--subscribe&feed_url=https%3A%2F%2Frsshub.rss3.workers.dev%2Fdedao%2Fknowledge",
    ],
  ])("supports the %s subscription URL convention", (_, search) => {
    expect(stageExternalRssRadarIntent("/board/2oxGHlh_QwT2", search))
      .toBe("/board/2oxGHlh_QwT2?layer=now")
    expect(consumeExternalRssRadarOpenRequest()).toEqual({
      feedUrl: "https://rsshub.rss3.workers.dev/dedao/knowledge",
    })
  })

  it("stages invalid input as a one-shot error intent", () => {
    expect(stageExternalRssRadarIntent("/", "?feed=not-a-url"))
      .toBe("/?layer=now")
    expect(consumeExternalRssRadarOpenRequest()).toEqual({
      message: "The RSS feed URL is invalid.",
    })
    expect(consumeExternalRssRadarOpenRequest()).toBeUndefined()
  })

  it("stages an empty feed parameter as a one-shot error intent", () => {
    expect(stageExternalRssRadarIntent("/", "?feed="))
      .toBe("/?layer=now")
    expect(consumeExternalRssRadarOpenRequest()).toEqual({
      message: "No RSS feed URL was provided.",
    })
  })

  it("rejects non-HTTP feed URLs", () => {
    expect(stageExternalRssRadarIntent(
      "/",
      "?feed=file%3A%2F%2F%2Ftmp%2Ffeed.xml",
    )).toBe("/?layer=now")
    expect(consumeExternalRssRadarOpenRequest()).toEqual({
      message: "The RSS feed URL must use HTTP or HTTPS.",
    })
  })
})
