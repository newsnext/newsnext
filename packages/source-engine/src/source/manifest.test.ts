import { createFetch } from "@newsnext/sdk/fetch"
import { describe, expect, it, vi } from "bun:test"
import { runtime } from "../../test/runtime"
import { parseSourceManifest } from "./definition"
import { resolveSourceManifest } from "./manifest"

const native = { host: "example.com" }
const browser = { host: "example.com", transport: "extension.background" } as const
const reference = "./loaders.ts#loadItems"
const custom = { baseUrl: "https://example.com/", title: "Example", color: "blue", snippets: { common: { loader: { type: "custom", load: reference } } }, feeds: [{ use: ["common"], id: "latest", network: [] }, { use: ["common"], id: "other", network: [], loader: { load: "./other.js#loadItems" } }] }
const context = () => ({ fetch: createFetch(), secrets: {}, signal: new AbortController().signal })

describe("source manifests", () => {
  it("validates Feed fields only after expansion and omission", () => {
    const source = {
      title: "Example",
      color: "blue",
      snippets: {
        _: { params: { limit: { type: "number", default: "invalid" } }, temporary: true },
        unused: { loader: { type: "unknown" } },
      },
      feeds: [{
        id: "latest", network: [],
        params: { limit: { title: "Limit", default: 10 } },
        loader: { type: "rss", url: "https://example.com/feed" },
        omit: ["temporary"],
      }],
    }
    expect(() => parseSourceManifest("example", source)).not.toThrow()
    expect(resolveSourceManifest("example", source, runtime).feeds.latest).toBeDefined()
    const invalid = { ...source, feeds: [{ ...source.feeds[0], params: { limit: { default: "invalid" } } }] }
    expect(() => parseSourceManifest("example", invalid)).not.toThrow()
    expect(() => resolveSourceManifest("example", invalid, runtime)).toThrow("Invalid Feed 'example:latest' at feeds[0].params")
  })

  it("locates schema errors in the authored fragment or omission", () => {
    const loader = { type: "html", url: "https://example.com/feed", fields: { title: "h2", url: { select: "a", attr: "href" } } }
    const source = { title: "Example", color: "blue", snippets: { _: { loader, network: [] } }, feeds: [{ id: "latest" }] }
    const typo = { ...loader, fields: { title: loader.fields.title, urrl: loader.fields.url } }
    expect(() => resolveSourceManifest("example", { ...source, snippets: { _: { loader: typo, network: [] } } }, runtime))
      .toThrow("at snippets._.loader.fields.urrl: unknown property 'urrl'")
    expect(() => resolveSourceManifest("example", { ...source, feeds: [{ id: "latest", omit: ["loader.fields.url"] }] }, runtime))
      .toThrow("at feeds[0].omit: must have required properties url")
  })

  it("defers unselected Feed content validation until that Feed is resolved", () => {
    const source = { ...custom, feeds: [...custom.feeds, { id: "broken", network: [], loader: 42 }] }
    expect(() => resolveSourceManifest("example", source, runtime, { feedKey: "latest" })).not.toThrow()
    expect(() => resolveSourceManifest("example", source, runtime, { feedKey: "broken" })).toThrow("Invalid Feed 'example:broken' at feeds[2].loader")
  })

  it("resolves all catalog metadata without importing author modules", () => {
    const importer = vi.fn()
    const source = resolveSourceManifest("example", custom, runtime, { importModule: importer })
    expect(Object.keys(source.feeds)).toEqual(["latest", "other"])
    expect(importer).not.toHaveBeenCalled()
  })

  it("expands snippets into array entries without mutating the manifest", () => {
    const manifest = structuredClone(custom)
    const source = resolveSourceManifest("example", manifest, runtime)
    expect(manifest).toEqual(custom)
    expect(source.feeds.latest).not.toHaveProperty("baseUrl")
    expect(source.feeds.latest).not.toHaveProperty("id")
  })

  it("rejects duplicate IDs even outside the selected Feed", () => {
    const feeds = [{ id: "latest", network: [] }, { id: "other", network: [] }, { id: "other", network: [] }]
    expect(() => resolveSourceManifest("example", { ...custom, feeds }, runtime, { feedKey: "latest" }))
      .toThrow("Duplicate Feed ID 'example:other'")
  })

  it.each([undefined, "", "invalid:id", "two words", "__proto__", "constructor", "prototype"])("rejects invalid local Feed ID %j", (id) => {
    expect(() => resolveSourceManifest("example", { ...custom, feeds: [{ use: ["common"], id }] }, runtime)).toThrow()
  })

  it("rejects object authoring and IDs in snippets", () => {
    expect(() => resolveSourceManifest("example", { ...custom, feeds: { latest: {} } }, runtime)).toThrow("Source must define feeds")
    expect(() => resolveSourceManifest("example", { ...custom, snippets: { common: { ...custom.snippets.common, id: "latest", network: [] } } }, runtime)).toThrow("snippets.common")
  })

  it("loads only the selected callback and preserves its parameters and context", async () => {
    const callback = vi.fn(async () => ({ items: [{ title: "Post", url: "/post" }] }))
    const importer = vi.fn(async () => ({ loadItems: callback }))
    const source = resolveSourceManifest("example", custom, runtime, { importModule: importer, feedKey: "latest" })
    const params = { owner: "alice" }
    const execution = context()
    await source.feeds.latest!.loader(params, execution)
    expect(importer).toHaveBeenCalledExactlyOnceWith("./loaders.ts")
    expect(callback).toHaveBeenCalledWith(params, { ...execution, resolveUrl: expect.any(Function) })
  })

  it("supports inherited declarative extraction with a request reference", async () => {
    const request = vi.fn(async ({ url }) => new Response(JSON.stringify([{ title: "Post", url }]), { headers: { "content-type": "application/json" } }))
    const importer = vi.fn(async () => ({ requestItems: request }))
    const source = resolveSourceManifest("example", { baseUrl: "https://example.com/", title: "Example", color: "blue", snippets: { common: { loader: { type: "json", request: "./loaders.ts#requestItems", fields: { title: "title", url: "url" } } } }, feeds: [{ use: ["common"], id: "latest", network: [], loader: { url: "/items", query: { owner: "{{ feed.params.owner }}" } }, params: { owner: { type: "text", title: "Owner", default: "alice" } } }] }, runtime, { importModule: importer })
    const output = await source.feeds.latest!.loader({ owner: "alice" }, context())
    expect(request.mock.calls[0]?.[0].url).toBe("https://example.com/items?owner=alice")
    expect(output).toMatchObject({ items: [{ title: ["Post"] }] })
  })

  it("supports Feed-specific loader kinds with shared non-loader snippets", async () => {
    const importer = vi.fn()
    const source = resolveSourceManifest("example", {
      ...custom,
      snippets: { common: { } },
      feeds: [{ use: ["common"], id: "latest", network: [], loader: { type: "json", url: "/items", fields: { title: "title", url: "url" } } }],
    }, runtime, { importModule: importer, feedKey: "latest" })
    const fetch = createFetch({ fetch: async () => new Response(JSON.stringify([{ title: "Post", url: "/post" }]), { headers: { "content-type": "application/json" } }) })
    const output = await source.feeds.latest!.loader({}, { ...context(), fetch })
    expect(output).toMatchObject({ items: [{ title: ["Post"] }] })
    expect(importer).not.toHaveBeenCalled()
  })

  it("reports a missing named function at execution without breaking the catalog", async () => {
    const source = resolveSourceManifest("example", custom, runtime, { importModule: async () => ({}), feedKey: "latest" })
    await expect(source.feeds.latest!.loader({}, context())).rejects.toThrow("must export function 'loadItems'")
  })

  it.each(["../outside.js", "/absolute.js", "./../outside.js", "https://example.com/code.js", "./code.json", "./loaders.js#extra"])("rejects invalid module reference %s", (module) => {
    expect(() => resolveSourceManifest("example", { ...custom, snippets: { common: { loader: { type: "custom", load: `${module}#loadItems` } } } }, runtime)).toThrow("Invalid Feed")
  })

  it.each(["./loaders.js", "./loaders.js#", "./loaders.js#bad.name", { module: "./loaders.js", export: "loadItems" }])("rejects malformed or object callback references %j", (load) => {
    expect(() => resolveSourceManifest("example", { ...custom, snippets: { common: { loader: { type: "custom", load } } } }, runtime)).toThrow("Invalid Feed")
  })

  it("rejects executable callbacks in a manifest", () => {
    expect(() => resolveSourceManifest("example", { ...custom, snippets: { common: { loader: { type: "custom", load: async () => ({ items: [] }) } } } }, runtime)).toThrow("Non-serializable")
  })

  it("rejects implicit defaults, nested snippet references and invalid use lists", () => {
    for (const patch of [
      { defaults: { baseUrl: "https://example.com" } },
      { snippets: { common: { use: ["other"] } } },
      { snippets: { common: { id: "feed" } } },
      { feeds: [{ id: "latest", network: [], use: "common" }] },
      { feeds: [{ id: "latest", network: [], use: [""] }] },
    ]) expect(() => resolveSourceManifest("example", { ...custom, ...patch }, runtime)).toThrow("Invalid Source")
  })

  it.each(["missing", "constructor", "toString"])("rejects unknown snippet %s even outside the selected Feed", (name) => {
    const feeds = [...custom.feeds, { id: "unselected", use: [name] }]
    expect(() => resolveSourceManifest("example", { ...custom, feeds }, runtime, { feedKey: "latest" }))
      .toThrow(`Invalid Feed 'example:unselected'.use: unknown snippet '${name}'`)
  })

  it("requires a complete loader after expansion and never applies unused snippets", () => {
    expect(() => resolveSourceManifest("example", { ...custom, feeds: [{ id: "latest", network: [] }] }, runtime)).toThrow("at feeds[0].loader: must have required properties loader")
    const source = resolveSourceManifest("example", {
      ...custom,
      feeds: [{ id: "latest", network: [], loader: { type: "rss", url: "https://other.test/feed" } }],
    }, runtime)
    expect(source.feeds.latest).not.toHaveProperty("baseUrl")
    expect(source.feeds.latest).not.toHaveProperty("use")
    expect(source).not.toHaveProperty("snippets")
  })

  it("produces the same collected data as fully written Feed configuration", async () => {
    const callback = async () => ({ items: [{ title: "Post", url: "/post" }] })
    const importer = async () => ({ loadItems: callback })
    const abbreviated = resolveSourceManifest("example", custom, runtime, { importModule: importer, feedKey: "latest" })
    const expanded = resolveSourceManifest("example", {
      title: custom.title,
      color: custom.color,
      feeds: [{ id: "latest", network: [], ...custom.snippets.common }],
    }, runtime, { importModule: importer })
    expect(await abbreviated.feeds.latest!.loader({}, context())).toEqual(await expanded.feeds.latest!.loader({}, context()))
  })

  it("applies the common _ snippet without a use declaration", () => {
    const source = resolveSourceManifest("example", { baseUrl: "https://example.com", title: "Example", color: "blue", snippets: {
      _: { network: [native] },
      rss: { loader: { type: "rss", url: "/feed" } },
    }, feeds: [
      { id: "named", use: ["rss"] },
      { id: "direct", network: [browser], loader: { type: "rss", url: "/other" } },
    ] }, runtime)
    expect(source.feeds.named).not.toHaveProperty("baseUrl")
    expect(source.feeds.named?.network).toEqual([native])
    expect(source.feeds.direct).not.toHaveProperty("baseUrl")
    expect(source.feeds.direct?.network).toEqual([browser])
  })

  it("rejects legacy transport and permission fields", () => {
    const source = {
      baseUrl: "https://example.com",
      title: "Example",
      color: "blue",
      feeds: [{ id: "latest", network: [], loader: { type: "rss", url: "/feed" } }],
    }
    expect(() => resolveSourceManifest("example", {
      ...source,
      feeds: [{ ...source.feeds[0], transport: "native" }],
    }, runtime)).toThrow(/transport/)
    for (const legacy of [
      { loader: { ...source.feeds[0]!.loader, transport: "native" } },
      { capabilities: { network: ["example.com"] } },
      { requestRules: [] },
    ]) expect(() => resolveSourceManifest("example", { ...source, feeds: [{ ...source.feeds[0], ...legacy }] }, runtime)).toThrow()
  })

  it("omits extraction fields for one Feed without affecting another", async () => {
    const source = resolveSourceManifest("example", { baseUrl: "https://example.com", title: "Example", color: "blue", snippets: {
      _: { },
      json: { loader: { type: "json", url: "/api", fields: { title: "title", url: "url", publishedAt: "timestamp" } } },
    }, feeds: [
      { id: "without-date", network: [], use: ["json"], omit: ["loader.fields.publishedAt"] },
      { id: "with-date", network: [], use: ["json"] },
    ] }, runtime)
    const fetch = createFetch({ fetch: async () => new Response(JSON.stringify([{ title: "Post", url: "/post", timestamp: 1700000000000 }])) })
    const execution = { ...context(), fetch }
    const without = await source.feeds["without-date"]!.loader({}, execution)
    const withDate = await source.feeds["with-date"]!.loader({}, execution)
    expect(without).toMatchObject({ items: [{ title: ["Post"] }] })
    expect(without).not.toMatchObject({ items: [{ publishedAt: expect.anything() }] })
    expect(withDate).toMatchObject({ items: [{ publishedAt: 1700000000000 }] })
    expect(source.feeds["without-date"]).not.toHaveProperty("omit")
  })

  it("validates complete loaders after omissions", () => {
    expect(() => resolveSourceManifest("example", {
      ...custom,
      feeds: [{ id: "latest", network: [], use: ["common"], omit: ["loader.load"] }],
    }, runtime)).toThrow("Invalid Feed 'example:latest' at feeds[0].omit: must have required properties load")
    const source = resolveSourceManifest("example", {
      ...custom,
      feeds: [{ id: "latest", network: [], use: ["common"], omit: ["loader.load"], loader: { type: "rss", url: "/feed" } }],
    }, runtime)
    expect(source.feeds.latest).not.toHaveProperty("baseUrl")
  })

  it.each(["", ".loader", "loader.", "loader..fields", "loader[0]", "loader fields"])("rejects malformed omit path %j", (path) => {
    expect(() => resolveSourceManifest("example", {
      ...custom,
      feeds: [{ id: "latest", network: [], use: ["common"], omit: [path] }],
    }, runtime)).toThrow("Invalid Source")
  })
})
