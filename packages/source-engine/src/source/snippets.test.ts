import { describe, expect, it } from "vitest"
import { expandFeedConfig } from "./snippets"

describe("source snippets", () => {
  const snippets = {
    common: { baseUrl: "https://example.com", metadata: { title: ["Common"], icon: "/icon" } },
    json: { loader: { type: "json" as const, url: "/api", fields: { title: "title", url: "url" }, query: { page: 1 } } },
    custom: { loader: { type: "custom" as const, load: "./loaders.js#load" as const } },
  }

  it("applies named snippets only when selected and removes use", () => {
    expect(expandFeedConfig({ baseUrl: "https://other.test" }, snippets)).toEqual({ baseUrl: "https://other.test" })
    expect(expandFeedConfig({ use: [] }, snippets)).toEqual({})
    expect(expandFeedConfig({ use: ["common", "custom"] }, snippets)).toEqual({ ...snippets.common, ...snippets.custom })
  })

  it("merges snippets in order, then the Feed, without mutating inputs", () => {
    const original = structuredClone(snippets)
    const feed = { use: ["common", "json"], loader: { query: { page: null }, fields: { title: "name" } }, metadata: { title: [] } }
    const before = structuredClone(feed)
    expect(expandFeedConfig(feed, snippets)).toEqual({
      baseUrl: "https://example.com",
      metadata: { title: [], icon: "/icon" },
      loader: { type: "json", url: "/api", fields: { title: "name", url: "url" }, query: { page: null } },
    })
    expect(feed).toEqual(before)
    expect(snippets).toEqual(original)
    const overlays = { first: { baseUrl: "https://first.test" }, last: { baseUrl: "https://last.test" } }
    expect(expandFeedConfig({ use: ["first", "last"] }, overlays).baseUrl).toBe("https://last.test")
    expect(expandFeedConfig({ use: ["last", "first"] }, overlays).baseUrl).toBe("https://first.test")
    expect(expandFeedConfig({ use: ["first", "last"], baseUrl: "https://feed.test" }, overlays).baseUrl).toBe("https://feed.test")
  })

  it("applies _ before named snippets and Feed overrides, even without use", () => {
    const fragments = { _: snippets.common, override: { baseUrl: "https://override.test", metadata: { title: ["Override"] } } }
    const before = structuredClone(fragments)
    expect(expandFeedConfig({}, fragments)).toEqual(snippets.common)
    expect(expandFeedConfig({ use: [] }, fragments)).toEqual(snippets.common)
    expect(expandFeedConfig({ use: ["override"] }, fragments)).toEqual({
      baseUrl: "https://override.test",
      metadata: { title: ["Override"], icon: "/icon" },
    })
    expect(expandFeedConfig({ use: ["override"], baseUrl: "https://feed.test" }, fragments).baseUrl).toBe("https://feed.test")
    expect(fragments).toEqual(before)
  })

  it("uses generic object merging even across loader types", () => {
    expect(expandFeedConfig({ use: ["json", "custom"] }, snippets).loader).toEqual({ ...snippets.json.loader, ...snippets.custom.loader })
  })

  it("omits object paths after all merging without changing shared snippets or Feed input", () => {
    const fragments = { _: snippets.common, json: snippets.json }
    const before = structuredClone(fragments)
    const feed = {
      use: ["json"],
      omit: ["metadata.title", "loader.fields.title", "loader.query.page", "metadata.missing"],
      loader: { fields: { title: "overridden" }, query: { page: null } },
    }
    const original = structuredClone(feed)
    expect(expandFeedConfig(feed, fragments)).toEqual({
      baseUrl: "https://example.com",
      metadata: { icon: "/icon" },
      loader: { type: "json", url: "/api", fields: { url: "url" }, query: {} },
    })
    expect(fragments).toEqual(before)
    expect(feed).toEqual(original)
    expect(expandFeedConfig({ use: ["json"] }, fragments).loader).toEqual(snippets.json.loader)
  })

  it("ignores missing paths, scalar and array traversal, and inherited properties", () => {
    const feed = {
      metadata: { title: ["Title"], icon: "/icon" },
      omit: ["missing.child", "metadata.icon.child", "metadata.title.0", "constructor.prototype", "metadata.toString"],
    }
    expect(expandFeedConfig(feed, {})).toEqual({ metadata: feed.metadata })
    expect(expandFeedConfig({ metadata: feed.metadata, omit: ["metadata", "metadata.title", "metadata"] }, {})).toEqual({})
  })
})
