import type { ValidateFunction } from "ajv"
import { readFile } from "node:fs/promises"
import { firstJsonSchemaIssue, sourceManifestSchema } from "@newsnext/sdk/schemas"
import { Ajv2020 } from "ajv/dist/2020.js"
import { beforeAll, describe, expect, it } from "vitest"

const schemas = new URL("../../../skills/newsnext-sdk/references/schemas/", import.meta.url)
const examples = new URL("../examples/", schemas)
const readJson = async (url: URL) => JSON.parse(await readFile(url, "utf8"))

describe("modular Source authoring schema", () => {
  let validate: ValidateFunction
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
  })

  it("resolves all modules and the shared parameter schema locally", () => {
    expect([...loaded].sort()).toEqual([
      "params.json",
      "source/feed.json",
      "source/fields.json",
      "source/loaders.json",
      "source/metadata.json",
      "source/radar.json",
      "source/request-rules.json",
      "source/transforms.json",
    ])
  })

  it.each(["rss", "json", "html"])("validates the published %s example", async (kind) => {
    expect(validate(await readJson(new URL(`${kind}-source/example.json`, examples)))).toBe(true)
  })

  it("validates the custom callback example", async () => {
    expect(validate(await readJson(new URL("custom-source/source.json", examples)))).toBe(true)
  })

  const loader = { type: "json", url: "https://example.com", fields: { title: "title", url: "url" } }
  const feed = { loader }
  it.each([
    [true, feed],
    [false, { loader: { type: "custom", load: { module: "./loaders.js", export: "loadItems" } } }],
    [true, { loader: { type: "custom", load: "./loaders.ts#loadItems" } }],
    [true, { loader: { ...loader, request: "./request.js#requestItems" } }],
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
    expect(validate(source)).toBe(valid)
    expect(firstJsonSchemaIssue(sourceManifestSchema, source) === undefined).toBe(valid)
  })
})
