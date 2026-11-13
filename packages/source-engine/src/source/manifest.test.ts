import { createFetch } from "@newsnext/sdk/fetch"
import { describe, expect, it, vi } from "vitest"
import { runtime } from "../../test/runtime"
import { resolveSourceManifest } from "./manifest"

const reference = "./loaders.ts#loadItems"
const custom = {
  title: "Example",
  color: "blue",
  defaults: { baseUrl: "https://example.com/", loader: { type: "custom", load: reference } },
  feeds: [{ id: "latest" }, { id: "other", loader: { load: "./other.js#loadItems" } }],
}
const context = () => ({ fetch: createFetch(), secrets: {}, signal: new AbortController().signal })

describe("source manifests", () => {
  it("resolves all catalog metadata without importing author modules", () => {
    const importer = vi.fn()
    const source = resolveSourceManifest("example", custom, runtime, importer)
    expect(Object.keys(source.feeds)).toEqual(["latest", "other"])
    expect(importer).not.toHaveBeenCalled()
  })

  it("merges defaults into array entries without mutating the manifest", () => {
    const manifest = structuredClone(custom)
    const source = resolveSourceManifest("example", manifest, runtime)
    expect(manifest).toEqual(custom)
    expect(source.feeds.latest?.baseUrl).toBe("https://example.com/")
    expect(source.feeds.latest).not.toHaveProperty("id")
  })

  it("rejects duplicate IDs even outside the selected Feed", () => {
    const feeds = [{ id: "latest" }, { id: "other" }, { id: "other" }]
    expect(() => resolveSourceManifest("example", { ...custom, feeds }, runtime, undefined, "latest"))
      .toThrow("Duplicate Feed ID 'example:other'")
  })

  it.each([undefined, "", "invalid:id", "two words", "__proto__", "constructor", "prototype"])("rejects invalid local Feed ID %j", (id) => {
    expect(() => resolveSourceManifest("example", { ...custom, feeds: [{ id }] }, runtime)).toThrow()
  })

  it("rejects object authoring and IDs in defaults", () => {
    expect(() => resolveSourceManifest("example", { ...custom, feeds: { latest: {} } }, runtime)).toThrow("Source must define feeds")
    expect(() => resolveSourceManifest("example", { ...custom, defaults: { ...custom.defaults, id: "latest" } }, runtime)).toThrow("defaults.id")
  })

  it("loads only the selected callback and preserves its parameters and context", async () => {
    const callback = vi.fn(async () => ({ items: [{ title: "Post", url: "/post" }] }))
    const importer = vi.fn(async () => ({ loadItems: callback }))
    const source = resolveSourceManifest("example", custom, runtime, importer, "latest")
    const params = { owner: "alice" }
    const execution = context()
    await source.feeds.latest!.loader(params, execution)
    expect(importer.mock.calls).toEqual([["./loaders.ts"]])
    expect(callback).toHaveBeenCalledWith(params, execution)
  })

  it("supports inherited declarative extraction with a request reference", async () => {
    const request = vi.fn(async ({ url }) => new Response(JSON.stringify([{ title: "Post", url }]), { headers: { "content-type": "application/json" } }))
    const importer = vi.fn(async () => ({ requestItems: request }))
    const source = resolveSourceManifest("example", {
      title: "Example",
      color: "blue",
      defaults: { baseUrl: "https://example.com/", loader: { type: "json", request: "./loaders.ts#requestItems", fields: { title: "title", url: "url" } } },
      feeds: [{ id: "latest", loader: { url: "/items", query: { owner: "{{ scope.params.owner }}" } }, params: { owner: { type: "text", title: "Owner", default: "alice" } } }],
    }, runtime, importer)
    const output = await source.feeds.latest!.loader({ owner: "alice" }, context())
    expect(request.mock.calls[0]?.[0].url).toBe("https://example.com/items?owner=alice")
    expect(output.result).toMatchObject({ items: [{ title: ["Post"] }] })
  })

  it("replaces an inherited custom loader when a Feed selects declarative extraction", async () => {
    const importer = vi.fn()
    const source = resolveSourceManifest("example", {
      ...custom,
      feeds: [{ id: "latest", loader: { type: "json", url: "/items", fields: { title: "title", url: "url" } } }],
    }, runtime, importer, "latest")
    const fetch = createFetch({ fetch: async () => new Response(JSON.stringify([{ title: "Post", url: "/post" }]), { headers: { "content-type": "application/json" } }) })
    const output = await source.feeds.latest!.loader({}, { ...context(), fetch })
    expect(output.result).toMatchObject({ items: [{ title: ["Post"] }] })
    expect(importer).not.toHaveBeenCalled()
  })

  it("reports a missing named function at execution without breaking the catalog", async () => {
    const source = resolveSourceManifest("example", custom, runtime, async () => ({}), "latest")
    await expect(source.feeds.latest!.loader({}, context())).rejects.toThrow("must export function 'loadItems'")
  })

  it.each(["../outside.js", "/absolute.js", "./../outside.js", "https://example.com/code.js", "./code.json", "./loaders.js#extra"])("rejects invalid module reference %s", (module) => {
    expect(() => resolveSourceManifest("example", { ...custom, defaults: { loader: { type: "custom", load: `${module}#loadItems` } } }, runtime)).toThrow("Invalid Source")
  })

  it.each(["./loaders.js", "./loaders.js#", "./loaders.js#bad.name", { module: "./loaders.js", export: "loadItems" }])("rejects malformed or object callback references %j", (load) => {
    expect(() => resolveSourceManifest("example", { ...custom, defaults: { loader: { type: "custom", load } } }, runtime)).toThrow("Invalid Source")
  })

  it("rejects executable callbacks in a manifest", () => {
    expect(() => resolveSourceManifest("example", { ...custom, defaults: { loader: { type: "custom", load: async () => ({ items: [] }) } } }, runtime)).toThrow("Non-serializable")
  })
})
