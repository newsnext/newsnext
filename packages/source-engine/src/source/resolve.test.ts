import type { SourceManifest } from "@newsnext/sdk/source"
import { createFetch } from "@newsnext/sdk/fetch"
import { describe, expect, it } from "bun:test"
import { resolveSource } from "../../test/runtime"
import { toFeedDescriptor } from "../request"

const source = { baseUrl: "https://example.com/", title: "Example", color: "slate", snippets: { common: {

  loader: { type: "rss", url: "/default.xml" },
} }, feeds: [{ use: ["common"], id: "feed", loader: { url: "https://example.com/feed.xml" }, params: { limit: { type: "number", title: "Limit", default: 10 } } }] } satisfies SourceManifest

describe("source manifest resolution", () => {
  it("resolves inherited static definitions without changing the input", () => {
    const json = resolveSource("example", JSON.parse(JSON.stringify(source))).feeds.feed!
    const resolved = resolveSource("example", source).feeds.feed!
    expect(toFeedDescriptor("example:feed", json)).toEqual(toFeedDescriptor("example:feed", resolved))
    expect(resolved.source).toEqual({ title: "Example", color: "slate", baseUrl: "https://example.com/" })
    expect(resolved.transport).toBe("browser")
  })

  it("inherits and overrides the loader HTTP transport", () => {
    const definition = {
      ...source,
      snippets: { common: { loader: { ...source.snippets.common.loader, transport: "native" } } },
      feeds: [
        { use: ["common"], id: "feed" },
        { use: ["common"], id: "browser", loader: { transport: "browser" } },
      ],
    } satisfies SourceManifest
    const resolved = resolveSource("example", definition)
    expect(toFeedDescriptor("example:feed", resolved.feeds.feed!).transport).toBe("native")
    expect(resolved.feeds.browser?.transport).toBe("browser")
    expect(() => resolveSource("example", {
      ...source,
      snippets: { common: { loader: { ...source.snippets.common.loader, transport: "auto" } } },
    })).toThrow()
  })

  it("allows callbacks only in loader slots without calling them during resolution", () => {
    let calls = 0
    const load = async () => {
      calls++
      return { items: [] }
    }
    const custom = { ...source, snippets: { common: { loader: { type: "custom" as const, load } } }, feeds: [{ use: ["common"], id: "feed" }] }
    expect(resolveSource("example", custom).feeds.feed?.loader).toBeTypeOf("function")
    expect(calls).toBe(0)
    expect(() => resolveSource("example", {
      ...source,
      snippets: { common: { metadata: { title: load } } },
    })).toThrow()
  })

  it("rejects invalid manifest fields", () => {
    for (const patch of [
      { unexpected: true },
      { vars: { labels: { all: "All" } } },
      { params: { limit: { type: "number", title: "Limit", default: "ten" } } },
      { capabilities: { network: "example.com" } },
      { loader: { sortByTimestamp: "yes" } },
    ]) {
      const invalid = { ...source, feeds: [{ ...source.feeds[0], ...patch }] }
      for (const input of [invalid, JSON.parse(JSON.stringify(invalid))]) {
        expect(() => resolveSource("example", input)).toThrow()
      }
    }
  })
})

describe("loader snippet expansion and complete validation", () => {
  const html = {
    type: "html",
    url: "/articles",
    decoding: "utf-8",
    items: "article",
    fields: { title: "h2", url: { select: "a", attr: "href" } },
  }
  const definition = (snippet: object, feed: object) => ({ baseUrl: "https://example.com", title: "Example", color: "blue", snippets: { common: { ...snippet } }, feeds: [{ use: ["common"], id: "feed", ...feed }] })

  it("inherits same-kind fields and replaces arrays without mutating definitions", async () => {
    const input = definition({
      loader: html,
      capabilities: { network: ["extra.example.com"] },
    }, {
      loader: { type: "html", fields: { title: "h3" } },
      capabilities: { network: [] },
    })
    const original = structuredClone(input)
    const feed = resolveSource("example", input).feeds.feed!
    expect(feed.capabilities.network).toEqual(["example.com"])
    const result = await feed.loader({}, {
      fetch: createFetch().extend({ fetch: async () => new Response("<article><h2>Old</h2><h3>New</h3><a href=\"/item\">Link</a></article>") }),
      secrets: {},
      signal: new AbortController().signal,
    })
    expect(result.items[0]).toMatchObject({ title: ["New"], url: "https://example.com/item" })
    expect(input).toEqual(original)
  })

  it("decodes non-UTF-8 HTML through the supplied Source runtime", async () => {
    const feed = resolveSource("example", definition({ loader: { ...html, decoding: "gb2312" } }, {})).feeds.feed!
    const body = new Uint8Array([
      ...new TextEncoder().encode("<article><h2>"),
      0xD6,
      0xD0,
      0xCE,
      0xC4,
      ...new TextEncoder().encode("</h2><a href=\"/item\">Link</a></article>"),
    ])
    const result = await feed.loader({}, {
      fetch: createFetch({ fetch: async () => new Response(body) }),
      secrets: {},
      signal: new AbortController().signal,
    })
    expect(result.items[0]).toMatchObject({ title: ["中文"], url: "https://example.com/item" })
  })

  it.each([
    { type: "json", url: "/api", fields: { title: "title", url: "url" } },
    { type: "rss", url: "/feed.xml" },
    { type: "custom", load: async () => ({ items: [] }) },
  ])("rejects incompatible inherited fields when switching to $type", (loader) => {
    expect(() => resolveSource("example", definition({ loader: html }, { loader }))).toThrow()
  })

  it("inherits untyped snippets when the Feed declares a loader kind", () => {
    const config: SourceManifest = {
      title: "Example",
      color: "blue",
      snippets: { common: { loader: { url: "https://example.com/api", fields: { title: "title" } } } },
      feeds: [{ use: ["common"], id: "feed", loader: { type: "json", fields: { url: "url" } } }],
    }
    expect(() => resolveSource("example", config)).not.toThrow()
  })

  it("rejects invalid merged loaders across loader kinds", () => {
    for (const loader of [{ type: "rss" }, { type: "json", url: "/api" }]) {
      expect(() => resolveSource("example", definition({ loader: html }, { loader }))).toThrow()
    }
  })

  it("requires complete title/url extraction after merging partial fields", () => {
    expect(() => resolveSource("example", definition({
      loader: { type: "json", url: "/api", fields: { title: "title" } },
    }, { loader: { fields: { url: "url" } } }))).not.toThrow()
    expect(() => resolveSource("example", definition({
      loader: { type: "json", url: "/api", fields: { title: "title" } },
    }, {}))).toThrow()
  })

  it("rejects HTML options on an implicitly inherited JSON loader", () => {
    expect(() => resolveSource("example", definition({
      loader: { type: "json", url: "/api", fields: { title: "title", url: "url" } },
    }, { loader: { fields: { title: { select: "title", attr: "href" } } } }))).toThrow()
  })

  it("rejects conflicting request methods after expanding snippets", () => {
    expect(() => resolveSource("example", definition({
      loader: { ...html, fetchOptions: { method: "GET" } },
    }, { loader: { request: async () => new Response("") } }))).toThrow()
  })

  it("rejects inherited custom callbacks on a declarative loader", () => {
    expect(() => resolveSource("example", definition({
      loader: { type: "custom", load: async () => ({ items: [] }) },
    }, { loader: { type: "rss", url: "/feed" } }))).toThrow()
  })

  it("inherits compatible fields across loader kinds", () => {
    expect(() => resolveSource("example", definition({
      loader: { type: "rss", url: "/api" },
    }, { loader: { type: "json", fields: { title: "title", url: "url" } } }))).not.toThrow()
  })
})
