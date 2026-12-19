import { describe, expect, it } from "bun:test"
import { callNative } from "../../../../scripts/test-feed-host"
import { expandFeedConfig } from "./snippets"

function inspectSourceFeed(sourceId: string, source: unknown, feedId: string) {
  return callNative("inspectFeed", { sourceId, source, feedId })
}

describe("feed expansion inspection", () => {
  const source = { baseUrl: "https://example.com", title: "Example", color: "blue", snippets: {
    _: { metadata: { title: ["Default"], icon: "/icon" } },
    json: { loader: { type: "json" as const, url: "/api", fields: { title: "title", url: "url", publishedAt: "createdAt" } } },
  }, feeds: [{ id: "latest", use: ["json"], omit: ["loader.fields.publishedAt", "metadata.missing"], loader: { fields: { title: "name" } }, metadata: { title: ["Latest"] } }] }

  it("reports final field origins and actual omissions using the canonical expansion", () => {
    const before = structuredClone(source)
    const result = inspectSourceFeed("example", source, "latest")
    const { id: _id, ...feed } = source.feeds[0]!
    expect(result.config).toEqual<ReturnType<typeof expandFeedConfig>>(expandFeedConfig(feed, source.snippets))
    expect(result.origins).toEqual({
      "/metadata/title": "feed",
      "/metadata/icon": "snippets._",
      "/loader/type": "snippets.json",
      "/loader/url": "snippets.json",
      "/loader/fields/title": "feed",
      "/loader/fields/url": "snippets.json",
    })
    expect(result.omitted).toEqual(["/loader/fields/publishedAt"])
    expect(result.feedId).toBe("example:latest")
    expect(source).toEqual(before)
  })

  it("tracks subtree replacement and escapes arbitrary object keys", () => {
    const result = inspectSourceFeed("example", {
      ...source,
      snippets: {
        _: { loader: { type: "json", fetchOptions: { headers: {}, json: { value: { child: 1 }, flag: null } } } },
        next: { loader: { fetchOptions: { headers: { "x/foo~bar": "value" }, json: { value: false, flag: { child: 2 } } } } },
      },
      feeds: [{ id: "latest", use: ["next"] }],
    }, "latest")
    expect(result.origins).toEqual({
      "/loader/type": "snippets._",
      "/loader/fetchOptions/headers/x~1foo~0bar": "snippets.next",
      "/loader/fetchOptions/json/value": "snippets.next",
      "/loader/fetchOptions/json/flag/child": "snippets.next",
    })
  })

  it("retains callback references and incomplete authoring values without executing modules", () => {
    const result = inspectSourceFeed("example", {
      ...source,
      snippets: { _: { loader: { type: "custom", load: "./never-run.js#load" } } },
      feeds: [{ id: "latest", omit: ["loader.type"] }],
    }, "latest")
    expect(result.config).toEqual({ loader: { load: "./never-run.js#load" } })
    expect(result.origins).toEqual({ "/loader/load": "snippets._" })
    expect(result.omitted).toEqual(["/loader/type"])
  })

  it("preserves structural validation and reports missing Feed or snippet references", () => {
    expect(() => inspectSourceFeed("example", source, "missing")).toThrow("Feed is unavailable")
    expect(() => inspectSourceFeed("example", { ...source, feeds: [{ id: "latest", use: ["missing"] }] }, "latest")).toThrow("unknown snippet 'missing'")
    expect(() => inspectSourceFeed("example", { ...source, feeds: [{ id: "latest" }, { id: "latest" }] }, "latest")).toThrow("Duplicate Feed ID")
    expect(() => inspectSourceFeed("example", { ...source, defaults: {} }, "latest")).toThrow("defaults")
  })
})
