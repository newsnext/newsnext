import type { SourceConfig } from "@newsnext/sdk/source"
import { describe, expect, it } from "vitest"
import { toFeedDescriptor } from "../request"
import { resolveSource } from "./source"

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
  })

  it("allows callbacks only in loader slots without calling them during resolution", () => {
    let calls = 0
    const load = async () => {
      calls++
      return { items: [] }
    }
    const custom = { ...source, defaults: { loader: { type: "custom" as const, load } } }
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
