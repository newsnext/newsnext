import { toFeedDescriptor } from "@newsnext/source-engine/request"
import { resolveSource } from "@newsnext/source-engine/source/source"
import { describe, expect, it } from "vitest"
import { bindLocalSource, serializeLocalSource } from "./source"

describe("local Source transport", () => {
  it("preserves defaults, callback identity and resolved descriptors", () => {
    const load = async () => ({ items: [{ title: "Title", url: "/story" }] })
    const source = {
      title: "Example",
      color: "slate" as const,
      defaults: { baseUrl: "https://example.com/", loader: { type: "custom" as const, load } },
      feeds: {
        feed: { metadata: { title: [{ name: "Feed", url: "/feed" }], url: "/feed" } },
        second: { metadata: { info: { source: { value: "Second" } } } },
      },
    }
    const serialized = serializeLocalSource(source)
    const wire = JSON.parse(JSON.stringify(serialized.source))
    const bound = bindLocalSource(wire, reference => serialized.functions.get(reference.$feedFunction)!.invoke)
    const loader = bound.defaults?.loader
    expect(loader && "load" in loader ? loader.load : undefined).toBe(load)
    expect(serialized.functions.size).toBe(1)
    const original = resolveSource("example", source)
    const restored = resolveSource("example", bound)
    for (const key of Object.keys(original.feeds)) {
      const id = `example:${key}`
      expect(toFeedDescriptor(id, restored.feeds[key]!)).toEqual(toFeedDescriptor(id, original.feeds[key]!))
    }
  })

  it("supports custom request callbacks without serializing their closure", () => {
    const request = async () => new Response("body")
    const { source, functions } = serializeLocalSource({
      title: "Example",
      color: "slate",
      feeds: { feed: { loader: { type: "json", url: "https://example.com/", request, fields: { title: "title", url: "url" } } } },
    })
    const bound = bindLocalSource(source, reference => functions.get(reference.$feedFunction)!.invoke)
    const loader = bound.feeds.feed?.loader
    expect(loader && "request" in loader ? loader.request : undefined).toBe(request)
    expect([...functions.values()][0]).toMatchObject({ kind: "request", feed: "feed" })
  })

  it("rejects functions outside supported slots and spoofed references", () => {
    expect(() => serializeLocalSource({ feeds: { feed: { metadata: { title: () => "bad" } } } })).toThrow("Unsupported Feed function")
    const value = { feeds: { feed: { loader: { load: { $feedFunction: "[\"defaults\",\"loader\",\"load\"]", kind: "load" } } } } }
    expect(() => bindLocalSource(value, () => () => undefined)).toThrow("Invalid Feed function reference")
    expect(() => serializeLocalSource(value)).toThrow("Reserved Feed key")
  })

  it("rejects cycles, non-JSON objects, unsafe keys and unbounded definitions", () => {
    const circular: Record<string, unknown> = {}
    circular.feeds = circular
    expect(() => serializeLocalSource(circular)).toThrow("Non-serializable")
    expect(() => serializeLocalSource({ feeds: { feed: { vars: { date: new Date() } } } })).toThrow("Non-serializable Feed object")
    expect(() => serializeLocalSource(JSON.parse("{\"sources\":{\"__proto__\":{}}}"))).toThrow("Reserved Feed key")
    expect(() => serializeLocalSource({ feeds: {} })).toThrow("feed count")
    expect(() => serializeLocalSource({ feeds: { feed: {} }, title: "x".repeat(2 * 1024 * 1024) })).toThrow("exceeds 2 MiB")
  })
})
