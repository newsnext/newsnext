import { describe, expect, it } from "bun:test"
import { expandFeedConfig } from "./snippets"

describe("source snippets", () => {
  const snippets = {
    common: { version: 1, metadata: { title: ["Common"], icon: "/icon" } },
    json: { loader: { type: "json" as const, url: "/api", fields: { title: "title", url: "url" }, query: { page: 1 } } },
    custom: { loader: { type: "custom" as const, load: "./loaders.js#load" as const } },
  }

  it("applies named snippets only when selected and removes use", () => {
    expect(expandFeedConfig({ version: 2 }, snippets)).toEqual({ version: 2 })
    expect(expandFeedConfig({ use: [] }, snippets)).toEqual({})
    expect(expandFeedConfig({ use: ["common", "custom"] }, snippets)).toEqual({ ...snippets.common, ...snippets.custom })
  })

  it("merges snippets in order, then the Feed, without mutating inputs", () => {
    const original = structuredClone(snippets)
    const feed = { use: ["common", "json"], loader: { query: { page: null }, fields: { title: "name" } }, metadata: { title: [] } }
    const before = structuredClone(feed)
    expect(expandFeedConfig(feed, snippets)).toEqual({
      version: 1,
      metadata: { title: [], icon: "/icon" },
      loader: { type: "json", url: "/api", fields: { title: "name", url: "url" }, query: { page: null } },
    })
    expect(feed).toEqual(before)
    expect(snippets).toEqual(original)
    const overlays = { first: { version: 3 }, last: { version: 4 } }
    expect(expandFeedConfig({ use: ["first", "last"] }, overlays).version).toBe(4)
    expect(expandFeedConfig({ use: ["last", "first"] }, overlays).version).toBe(3)
    expect(expandFeedConfig({ use: ["first", "last"], version: 5 }, overlays).version).toBe(5)
  })

  it("applies _ before named snippets and Feed overrides, even without use", () => {
    const fragments = { _: snippets.common, override: { version: 6, metadata: { title: ["Override"] } } }
    const before = structuredClone(fragments)
    expect(expandFeedConfig({}, fragments)).toEqual(snippets.common)
    expect(expandFeedConfig({ use: [] }, fragments)).toEqual(snippets.common)
    expect(expandFeedConfig({ use: ["override"] }, fragments)).toEqual({
      version: 6,
      metadata: { title: ["Override"], icon: "/icon" },
    })
    expect(expandFeedConfig({ use: ["override"], version: 5 }, fragments).version).toBe(5)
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
      version: 1,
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
