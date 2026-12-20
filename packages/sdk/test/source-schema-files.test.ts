import type { ValidateFunction } from "ajv"
import { readFile } from "node:fs/promises"
import { feedConfigSchema, firstJsonSchemaIssue, sourceManifestSchema } from "@newsnext/sdk/schemas"
import { Ajv2020 } from "ajv/dist/2020.js"
import { beforeAll, describe, expect, it } from "bun:test"

const schemas = new URL("../../../skills/newsnext-sdk/references/schemas/", import.meta.url)
const examples = new URL("../examples/", schemas)
const readJson = async (url: URL) => JSON.parse(await readFile(url, "utf8"))

describe("source envelope and complete Feed schemas", () => {
  let validate: ValidateFunction
  let validateFeed: ValidateFunction
  const loaded = new Set<string>()

  beforeAll(async () => {
    const ajv = new Ajv2020({
      strict: false,
      loadSchema: async (uri) => {
        if (!uri.startsWith(schemas.href)) throw new Error(`Unexpected schema URL: ${uri}`)
        loaded.add(uri.slice(schemas.href.length))
        return readJson(new URL(uri))
      },
    })
    const entry = new URL("source.json", schemas)
    validate = await ajv.compileAsync({ ...await readJson(entry), $id: entry.href })
    const feedEntry = new URL("feed.json", schemas)
    validateFeed = await ajv.compileAsync({ ...await readJson(feedEntry), $id: feedEntry.href })
  })

  it("resolves Feed modules and the shared parameter schema locally", () => {
    expect([...loaded].sort()).toEqual([
      "params.json",
      "source/fields.json",
      "source/loaders.json",
      "source/metadata.json",
      "source/radar.json",
      "source/transforms.json",
    ])
  })

  it.each(["rss", "json", "html"])("validates the published %s example", async (kind) => {
    const source = await readJson(new URL(`${kind}-source/example.json`, examples))
    expect(validate(source)).toBe(true)
    for (const { id, ...feed } of source.feeds) expect(validateFeed(feed), id).toBe(true)
  })

  it("validates the custom callback example", async () => {
    const source = await readJson(new URL("custom-source/source.json", examples))
    expect(validate(source)).toBe(true)
    for (const { id, ...feed } of source.feeds) expect(validateFeed(feed), id).toBe(true)
  })

  it("validates explicit snippets and rejects recursive fragments and implicit defaults", () => {
    const source = {
      title: "Example",
      color: "blue",
      snippets: { json: { loader: { type: "json", fields: { title: "title" } } } },
      feeds: [{ id: "latest", use: ["json"], omit: ["loader.fields.publishedAt"], loader: { url: "https://example.com", fields: { url: "url" } } }],
    }
    expect(validate(source)).toBe(true)
    for (const patch of [
      { defaults: {} },
      { snippets: { nested: { use: ["json"] } } },
      { snippets: { nested: { id: "feed" } } },
      { snippets: { nested: { omit: ["loader.fields.title"] } } },
      { feeds: [{ id: "latest", use: "json" }] },
      { feeds: [{ id: "latest", omit: "loader" }] },
      { feeds: [{ id: "latest", omit: ["loader..fields"] }] },
    ]) {
      expect(validate({ ...source, ...patch })).toBe(false)
    }
  })

  const loader = { type: "json", url: "https://example.com", fields: { title: "title", url: "url" } }
  const feed = { loader }
  it.each([
    [true, feed],
    [true, { loader: { ...loader, fetchOptions: { retry: 0 } } }],
    [true, { loader: { ...loader, fetchOptions: { retry: 63 } } }],
    [false, { loader: { ...loader, fetchOptions: { retry: 64 } } }],
    [false, { loader: { ...loader, fetchOptions: { retry: -1 } } }],
    [false, { loader: { ...loader, fetchOptions: { retry: 0.5 } } }],
    [false, { loader: { ...loader, fetchOptions: { retry: "{{ feed.params.count }}" } } }],
    [true, { loader: { ...loader, embeddedJson: { select: "script" } } }],
    [false, { loader: { ...loader, embeddedJson: { select: "script", attr: "" } } }],
    [false, { loader: { ...loader, sortByTimestamp: "yes" } }],
    [false, { loader: { ...loader, query: { nested: {} } } }],
    [false, { loader: { type: "custom", load: { module: "./loaders.js", export: "loadItems" } } }],
    [true, { loader: { type: "custom", load: "./loaders.ts#loadItems" } }],
    [true, { loader: { type: "json", fields: loader.fields, request: "./request.js#requestItems" } }],
    [false, { loader: { ...loader, request: "./request.js#requestItems" } }],
    [false, { loader: { type: "custom", load: "../outside.js#loadItems" } }],
    [false, { loader: { type: "custom", load: "./loaders.js" } }],
    [false, { loader: { ...loader, request: "./request.js#requestItems", fetchOptions: {} } }],
    [true, { ...feed, metadata: { title: [{ name: "Collection" }], info: { author: { name: "Alice" } } } }],
    [true, { ...feed, radar: [{ id: "page", match: { hosts: ["example.com"] }, patch: { metadata: { title: [{ name: { select: "h1", transform: "normalize_whitespace" } }] } } }] }],
    [false, { loader: { ...loader, fields: { title: "title" } } }],
    [false, { loader: { ...loader, fields: { ...loader.fields, title: { attr: "href" } } } }],
    [false, { loader: { ...loader, fields: { ...loader.fields, title: { transform: "unknown" } } } }],
    [false, { ...feed, metadata: { info: { author: { icon: "avatar" } } } }],
    [false, { ...feed, params: { limit: { type: "number", title: "Limit", default: "ten" } } }],
    [false, { ...feed, radar: [{ id: "page", match: { hosts: ["example.com"] }, patch: { metadata: { title: [{ name: { typo: true } }] } } }] }],
    [false, { ...feed, requestRules: [{ action: { type: "block" }, condition: { requestDomains: ["example.com"], typo: true } }] }],
  ])("preserves validation across file references: %s %j", (valid, definition) => {
    const source = { title: "Example", color: "blue", feeds: [{ id: "feed", ...definition }] }
    expect(validate(source)).toBe(true)
    expect(firstJsonSchemaIssue(sourceManifestSchema, source)).toBeUndefined()
    const config = { network: [], ...definition }
    expect(validateFeed(config)).toBe(valid)
    expect(firstJsonSchemaIssue(feedConfigSchema, config) === undefined).toBe(valid)
  })
})
