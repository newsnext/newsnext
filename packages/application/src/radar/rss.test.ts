import type { FeedDescriptor } from "@newsnext/sdk/models"
import { expect, it } from "vitest"
import { createRssRadarSuggestions, normalizeRssUrl } from "./rss"

const feed: FeedDescriptor = { id: "rss:feed", version: 1, source: { title: "RSS", color: "orange" }, metadata: {}, capabilities: { network: ["*"], cookies: [] } }

it("normalizes declared feed URLs without upgrading HTTP or accepting executable URLs", () => {
  expect(normalizeRssUrl("/feed.xml#latest", "http://example.com/blog")).toBe("http://example.com/feed.xml")
  expect(normalizeRssUrl("feed:https://example.com/feed")).toBe("https://example.com/feed")
  expect(normalizeRssUrl("feed://example.com/feed")).toBe("https://example.com/feed")
  for (const value of ["javascript:alert(1)", "file:///tmp/feed.xml", "https://user:secret@example.com/feed"])
    expect(normalizeRssUrl(value)).toBeUndefined()
})

it("deduplicates RSS URLs and preserves card creation metadata", () => {
  const suggestions = createRssRadarSuggestions(feed, "https://example.com/blog", [
    { url: "/feed.xml", title: "Blog", icon: "/icon.png" },
    { url: "https://example.com/feed.xml#duplicate" },
    { url: "https://example.com/atom", title: "Atom" },
  ])
  expect(suggestions).toHaveLength(2)
  expect(suggestions[0]).toMatchObject({ kind: "rss", feedId: "rss:feed", patch: { params: { url: "https://example.com/feed.xml" }, metadata: { title: ["Blog"], url: "https://example.com/blog", icon: "https://example.com/icon.png" } } })
  expect(suggestions[1]?.kind).toBe("rss")
  expect(createRssRadarSuggestions(undefined, "https://example.com", [{ url: "/feed" }])).toEqual([])
})
