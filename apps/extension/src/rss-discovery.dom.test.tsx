import { afterEach, expect, it, vi } from "vitest"
import { discoverPageFeeds, readPageFeeds } from "./rss-discovery"

const script = vi.hoisted(() => vi.fn())
vi.mock("@wxt-dev/browser", () => ({ browser: { scripting: { executeScript: script } } }))
afterEach(() => {
  document.head.replaceChildren()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

it("discovers RSS, Atom and JSON Feed declarations, relative URLs and subscription links", () => {
  document.head.innerHTML = `<base href="http://example.com/blog/"><title>Blog</title><link rel="icon" href="/icon.png"><link rel="alternate" type="application/rss+xml" href="../feed.xml" title="Posts"><link type="application/atom+xml; charset=utf-8" href="/atom"><link type="application/feed+json" href="/feed.json"><link type="text/css" href="/style.css"><link type="application/rss+xml" href="javascript:alert(1)">`
  document.body.innerHTML = `<a href="feed:http://example.com/feed.xml#duplicate">RSS</a><a href="/rss">Subscribe</a><a href="https://example.com/docs/rss-guide">RSS guide</a>`
  const feeds = discoverPageFeeds(document.location.href)
  expect(feeds.map(feed => feed.url)).toEqual(["http://example.com/feed.xml", "http://example.com/atom", "http://example.com/feed.json", "http://example.com/rss"])
  expect(feeds[0]).toMatchObject({ title: "Posts", icon: "http://example.com/icon.png" })
  expect(discoverPageFeeds("https://a-different-page.example/")).toEqual([])
})

it.each([
  `<rss version="2.0"><channel><title>Direct RSS</title></channel></rss>`,
  `<feed xmlns="http://www.w3.org/2005/Atom"><title>Direct Atom</title></feed>`,
  JSON.stringify({ version: "https://jsonfeed.org/version/1.1", title: "Direct JSON", items: [] }),
])("recognizes direct feed documents rendered in a pre element", (content) => {
  const pre = document.createElement("pre")
  pre.textContent = content
  document.body.append(pre)
  const feeds = discoverPageFeeds(document.location.href)
  expect(feeds).toHaveLength(1)
  expect(feeds[0]?.url).toBe(document.location.href)
  expect(feeds[0]?.title).toMatch(/^Direct /)
})

it("does not mistake ordinary JSON for a subscription", () => {
  document.body.innerHTML = "<pre>{\"title\":\"not a feed\",\"items\":[]}</pre>"
  expect(discoverPageFeeds(document.location.href)).toEqual([])
})

it("recognizes direct feeds when the browser's XML viewer blocks script injection", async () => {
  script.mockRejectedValue(new Error("Cannot access this page"))
  const request = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("<rss version=\"2.0\"><channel><title>RSS</title></channel></rss>"))
  expect(await readPageFeeds(7, "https://example.com/feed.xml")).toEqual([{ url: "https://example.com/feed.xml" }])
  expect(request).toHaveBeenCalledTimes(1)
  expect(await readPageFeeds(7, "https://example.com/article")).toEqual([])
  expect(request).toHaveBeenCalledTimes(1)
})
