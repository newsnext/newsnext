import type { SourceConfig } from "@newsnext/sdk/source"
import { createFetch } from "@newsnext/sdk/fetch"
import { describe, expect, it } from "vitest"
import { resolveSource } from "../../test/runtime"
import { toFeedDescriptor } from "../request"

const source: SourceConfig = {
  title: "Example",
  color: "slate",
  defaults: {
    baseUrl: "https://example.com/",
    vars: { endpoint: { origin: "https://example.com", version: "v1" } },
    loader: { type: "rss", url: "/default.xml" },
  },
  feeds: {
    feed: {
      vars: { endpoint: { version: "v2" } },
      loader: { url: "{{ source.vars.endpoint.origin }}/feed.xml" },
      params: { limit: { type: "number", title: "Limit", default: 10 } },
    },
  },
}

describe("unified Source resolution", () => {
  it("resolves JSON and module definitions with identical inherited data", () => {
    const json = resolveSource("example", JSON.parse(JSON.stringify(source))).feeds.feed!
    const module = resolveSource("example", source).feeds.feed!
    expect(toFeedDescriptor("example:feed", json)).toEqual(toFeedDescriptor("example:feed", module))
    expect(module.vars).toEqual({ endpoint: { origin: "https://example.com", version: "v2" } })
    expect(module.source).toEqual({ title: "Example", color: "slate" })
    expect(module.transport).toBe("browser")
  })

  it("inherits and overrides the loader HTTP transport", () => {
    const definition = { ...source, defaults: { ...source.defaults, transport: "native" as const }, feeds: { feed: {}, browser: { transport: "browser" as const } } }
    const resolved = resolveSource("example", definition)
    expect(toFeedDescriptor("example:feed", resolved.feeds.feed!).transport).toBe("native")
    expect(resolved.feeds.browser?.transport).toBe("browser")
    expect(() => resolveSource("example", { ...source, defaults: { ...source.defaults, transport: "auto" } })).toThrow()
  })

  it("allows callbacks only in loader slots without calling them during resolution", () => {
    let calls = 0
    const load = async () => {
      calls++
      return { items: [] }
    }
    const custom = { ...source, defaults: { loader: { type: "custom" as const, load } }, feeds: { feed: {} } }
    expect(resolveSource("example", custom).feeds.feed?.loader).toBeTypeOf("function")
    expect(calls).toBe(0)
    expect(() => resolveSource("example", {
      ...source,
      defaults: { vars: { value: load } },
    })).toThrow()
  })

  it("rejects the same invalid fields for JSON and module definitions", () => {
    for (const patch of [
      { unexpected: true },
      { params: { limit: { type: "number", title: "Limit", default: "ten" } } },
      { capabilities: { network: "example.com" } },
      { loader: { sortByTimestamp: "yes" } },
    ]) {
      const invalid = { ...source, feeds: { feed: { ...source.feeds.feed, ...patch } } }
      for (const input of [invalid, JSON.parse(JSON.stringify(invalid))]) {
        expect(() => resolveSource("example", input)).toThrow()
      }
    }
  })
})

describe("loader defaults and complete validation", () => {
  const html = {
    type: "html",
    url: "/articles",
    decoding: "utf-8",
    items: "article",
    fields: { title: "h2", url: { select: "a", attr: "href" } },
  }
  const definition = (defaults: object, feed: object) => ({
    title: "Example",
    color: "blue",
    defaults: { baseUrl: "https://example.com", ...defaults },
    feeds: { feed },
  })

  it("inherits same-kind fields and replaces arrays without mutating definitions", async () => {
    const input = definition({
      loader: html,
      vars: { nested: { keep: 1, clear: "default" }, list: [1, 2] },
      capabilities: { network: ["extra.example.com"] },
    }, {
      loader: { type: "html", fields: { title: "h3" } },
      vars: { nested: { clear: null }, list: [] },
      capabilities: { network: [] },
    })
    const original = structuredClone(input)
    const feed = resolveSource("example", input).feeds.feed!
    expect(feed.vars).toEqual({ nested: { keep: 1, clear: null }, list: [] })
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
  ])("replaces the whole loader when switching to $type", (loader) => {
    expect(() => resolveSource("example", definition({ loader: html }, { loader }))).not.toThrow()
  })

  it("inherits untyped defaults when the Feed declares a loader kind", () => {
    const config: SourceConfig = {
      title: "Example",
      color: "blue",
      defaults: { loader: { url: "https://example.com/api", fields: { title: "title" } } },
      feeds: { feed: { loader: { type: "json", fields: { url: "url" } } } },
    }
    expect(() => resolveSource("example", config)).not.toThrow()
  })

  it("does not inherit a URL or fields across loader kinds", () => {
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

  it("rejects conflicting request methods after merging defaults", () => {
    expect(() => resolveSource("example", definition({
      loader: { ...html, fetchOptions: { method: "GET" } },
    }, { loader: { request: async () => new Response("") } }))).toThrow()
  })

  it("replaces custom callbacks when switching to a declarative loader", () => {
    expect(() => resolveSource("example", definition({
      loader: { type: "custom", load: async () => ({ items: [] }) },
    }, { loader: { type: "rss", url: "/feed" } }))).not.toThrow()
  })
})
