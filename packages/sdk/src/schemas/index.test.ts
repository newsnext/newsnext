import { readFile } from "node:fs/promises"
import * as Value from "typebox/value"
import { describe, expect, it } from "bun:test"
import {
  checkNewsItem,
  feedConfigSchema,
  firstJsonSchemaIssue,
  newsItemSchema,
  paramsSchema,
  sourceManifestSchema,
  widgetManifestSchema,
} from "./index"

it("accepts whitespace in article content but rejects empty strings", () => {
  for (const key of ["text", "markdown", "thumbnail"]) {
    for (const value of ["", "\n", "\u3000", "标题", "💡"]) {
      const item = { title: ["Post"], url: "/post", content: { [key]: value } }
      expect(checkNewsItem(item)).toBe(value.length > 0)
      expect(Value.Check(newsItemSchema, item)).toBe(value.length > 0)
    }
  }
})

it("keeps Web item checks and field diagnostics consistent with the SDK contract", () => {
  for (const patch of [
    { content: { text: "\n" } },
    { content: { markdown: "Article", pictures: ["/image"] } },
    { stats: { score: -3, views: 0 }, info: { authors: [{ name: "Alice" }], available: false } },
    { content: { text: "Article", markdown: "Article" } },
    { info: { ["__proto__"]: 1 } },
    { info: { price: { value: Number.NaN } } },
    { stats: { likes: -1 } },
    { title: ["\uFEFF\u3000"] },
    { publishedAt: Infinity },
    { url: null },
  ]) {
    const item = { title: ["Post"], url: "/post", ...patch }
    const valid = Value.Check(newsItemSchema, item)
    expect(checkNewsItem(item)).toBe(valid)
    expect(checkNewsItem.errors === null).toBe(valid)
  }
})

describe("portable manifest schemas", () => {
  it("reports the first issue with its path and message for caller-supplied schemas", () => {
    const schema = { type: "array", items: { type: "string", minLength: 2 } }
    expect(firstJsonSchemaIssue(schema, ["ok"])).toBeUndefined()
    expect(firstJsonSchemaIssue(schema, ["ok", "", "a"])).toEqual({
      instancePath: "/1",
      message: expect.any(String),
    })
  })

  it("checks parameter keys and defaults against the published schema", () => {
    const limit = { type: "number", title: "Limit", default: 10 }
    expect(firstJsonSchemaIssue(paramsSchema, { limit })).toBeUndefined()
    for (const value of [
      { "bad key": limit },
      { limit: { ...limit, default: "10" } },
      { limit: { ...limit, default: Number.NaN } },
      null,
    ]) expect(firstJsonSchemaIssue(paramsSchema, value)).toBeDefined()
  })

  it("requires local .js or .ts files for Source, Widget and Action callbacks", () => {
    for (const [load, valid] of [
      ["./lib/load.js#run", true],
      ["./lib/load.ts#run", true],
      ["./lib/load.mjs#run", false],
      ["./lib/load.mts#run", false],
      ["./node_modules/lib/load.js#run", false],
      ["./lib/NODE_MODULES/load.js#run", false],
    ] as const) {
      const loader = { type: "custom", load }
      const feed = { loader, network: [] }
      const action = { title: "Test", actions: { run: load }, view: { entry: "view.js" } }
      expect(firstJsonSchemaIssue(feedConfigSchema, feed) === undefined).toBe(valid)
      expect(firstJsonSchemaIssue(feedConfigSchema, { ...feed, loader: { type: "rss", request: load } }) === undefined).toBe(valid)
      expect(firstJsonSchemaIssue(widgetManifestSchema, { title: "Test", loader }) === undefined).toBe(valid)
      expect(firstJsonSchemaIssue(widgetManifestSchema, action) === undefined).toBe(valid)
    }
  })

  it("keeps declarative extraction in Sources", () => {
    for (const type of ["json", "html", "rss"]) {
      const loader = { type, url: "https://example.com", ...(type === "rss" ? {} : { fields: { title: "title", url: "url" } }) }
      expect(firstJsonSchemaIssue(widgetManifestSchema, { title: "Test", loader })).toBeDefined()
    }
  })

  it("validates both manifests and parameter definitions", () => {
    expect(firstJsonSchemaIssue(widgetManifestSchema, {
      title: "Feed",
      view: { preset: "live-card", query: "feed" },
      loader: { type: "history", queries: { feed: { type: "latest", limit: 20 } } },
    })).toBeUndefined()
    expect(firstJsonSchemaIssue(widgetManifestSchema, {
      loader: { type: "history", queries: { feed: { type: "latest", limit: 0 } } },
    })).toBeDefined()

    const source = {
      title: "Feed",
      color: "slate",
      feeds: [{ id: "latest", loader: { type: "rss", url: "https://example.com/feed" } }],
    }
    expect(firstJsonSchemaIssue(sourceManifestSchema, source)).toBeUndefined()
    expect(firstJsonSchemaIssue(sourceManifestSchema, { ...source, color: "unknown" })?.instancePath).toBe("/color")
    expect(firstJsonSchemaIssue(sourceManifestSchema, {
      ...source,
      feeds: [{ id: "latest", use: "common" }],
    })).toBeDefined()

    expect(firstJsonSchemaIssue(paramsSchema, {
      limit: { type: "number", title: "Limit", default: 10 },
    })).toBeUndefined()
    expect(firstJsonSchemaIssue(paramsSchema, {
      limit: { type: "number", title: "Limit", default: "ten" },
    })).toBeDefined()
  })

  it("accepts complete info entries and rejects detached annotation declarations", () => {
    const feed = (extra: object) => ({ network: [], loader: { type: "rss", url: "https://example.com/feed" }, ...extra })
    expect(firstJsonSchemaIssue(feedConfigSchema, feed({ metadata: { title: [{ id: "test:playlist:1", name: "Playlist", icon: "/cover" }], id: "test:playlist:1", icon: "/cover", info: { artists: [{ name: "Alice" }], available: false } } }))).toBeUndefined()
    expect(firstJsonSchemaIssue(feedConfigSchema, feed({ metadata: { title: "Hottest" } }))).toBeUndefined()
    expect(firstJsonSchemaIssue(feedConfigSchema, feed({ name: "   " }))?.instancePath).toBe("/name")
    for (const extra of [
      { metadata: { name: "Legacy name" } },
      { metadata: { label: "Legacy label" } },
      { metadata: { title: [{ field: "author.name", text: "Alice" }] } },
      { metadata: { info: { author: { value: "Alice", icon: "/avatar" } } } },
      { loader: { type: "rss", url: "https://example.com/feed", annotation: "Duplicate" } },
      { loader: { type: "json", url: "https://example.com/feed", fields: { info: { author: { icon: "avatar" } } } } },
    ]) expect(firstJsonSchemaIssue(feedConfigSchema, feed(extra))).toBeDefined()
  })

  it("validates transforms in scalar and grouped fields", () => {
    const feed = (fields: object) => ({
      network: [],
      loader: { type: "json", url: "https://example.com", fields },
    })
    expect(firstJsonSchemaIssue(feedConfigSchema, feed({
      title: { select: "title", transform: ["strip_html", { op: "truncate", length: 80 }] },
      url: "url",
      stats: { views: { select: "views", transform: "parse_compact_number" } },
    }))).toBeUndefined()
    for (const fields of [
      { title: { transform: "unknown" } },
      { stats: { views: { transform: { op: "truncate", length: -1 } } } },
    ]) {
      expect(firstJsonSchemaIssue(feedConfigSchema, feed(fields))).toBeDefined()
    }
  })

  it.each([
    { type: "json", url: "https://example.com" },
    { type: "json", url: "https://example.com", fields: { title: "title" } },
    { type: "json", url: "https://example.com", fields: { title: { select: "title", attr: "href" }, url: "url" } },
    { type: "json", url: "https://example.com", fields: { title: "title", url: "url", stats: { typo: "count" } } },
    { type: "html", url: "https://example.com", fields: { title: "h1", url: "a", content: { typo: "p" } } },
    { type: "html", url: "https://example.com", fields: { title: { traverse: { type: "parent", typo: true } }, url: "a" } },
    { type: "html", url: "https://example.com", fields: { title: "h1", url: "a", mark: { label: "span" } } },
    { type: "rss", url: "https://example.com", fields: { title: "h1" } },
    { type: "rss", url: "https://example.com", decoding: "gb2312" },
  ])("rejects incomplete loaders and fields from other loader kinds: %j", (loader) => {
    expect(firstJsonSchemaIssue(feedConfigSchema, { loader, network: [] })).toBeDefined()
  })

  it("validates secret and network rule structures", () => {
    const feed = { loader: { type: "rss", url: "https://example.com" } }
    const secret = { type: "cookie", key: "session", origin: "https://example.com", itemKey: "session" }
    const rule = { host: "example.com", transport: "extension.fetch" }
    const imageProxy = [{ host: rule.host, headers: { Referer: "https://example.com" } }, { host: "cdn.example.com", transport: "extension.fetch" }]
    expect(firstJsonSchemaIssue(feedConfigSchema, { ...feed, secrets: [secret], network: [rule], imageProxy })).toBeUndefined()
    expect(firstJsonSchemaIssue(feedConfigSchema, { ...feed, network: [{ host: rule.host }] })).toBeUndefined()
    expect(firstJsonSchemaIssue(feedConfigSchema, { ...feed, network: [{ ...rule, transport: "direct" }] })).toBeUndefined()
    expect(firstJsonSchemaIssue(feedConfigSchema, feed)).toBeDefined()
    for (const extra of [
      { secrets: [{ ...secret, typo: true }] },
      { secrets: [{ ...secret, type: "unknown" }] },
      { secrets: [{ ...secret, origin: "https://example.com/path" }] },
      { network: [{ ...rule, typo: true }] },
      { network: [{ ...rule, scope: "image" }] },
      { network: [{ ...rule, priority: 2 }] },
      { network: [{ ...rule, resourceTypes: ["image"] }] },
      { network: [{ ...rule, transport: "auto" }] },
      { network: [{ ...rule, scheme: "file" }] },
      { network: [{ condition: { origin: "https://example.com" }, action: { transport: "direct" } }] },
      { network: [{ ...rule, headers: { Referer: "https://example.com" } }] },
      { imageProxy: [{ host: rule.host, headers: { Referer: 42 } }] },
      { imageProxy: [{ host: rule.host, methods: ["POST"] }] },
      { imageProxy: [{ host: rule.host, priority: 2 }] },
    ]) expect(firstJsonSchemaIssue(feedConfigSchema, { ...feed, network: [rule], ...extra })).toBeDefined()
  })

  it("keeps skill examples compatible with their published schemas", async () => {
    const examples = new URL("../../../../skills/newsnext-sdk/references/examples/", import.meta.url)
    const manifests = [
      [sourceManifestSchema, "rss-source/example.json"],
      [sourceManifestSchema, "json-source/example.json"],
      [sourceManifestSchema, "html-source/example.json"],
      [widgetManifestSchema, "preview-links-widget/widget.json"],
      [widgetManifestSchema, "word-cloud-widget/widget.json"],
    ] as const

    for (const [schema, path] of manifests) {
      const value: unknown = JSON.parse(await readFile(new URL(path, examples), "utf8"))
      expect(firstJsonSchemaIssue(schema, value), path).toBeUndefined()
    }
  })
})

it("validates Widget event declarations and explicit capabilities", () => {
  const definition = {
    title: "Daily report",
    on: { schedule: [{ cron: "0 9 * * *", timezone: "Asia/Shanghai" }] },
    loader: { type: "custom", load: "./data.js#load" },
  }
  expect(firstJsonSchemaIssue(widgetManifestSchema, definition)).toBeUndefined()
  expect(firstJsonSchemaIssue(widgetManifestSchema, { ...definition, on: {} })).toBeUndefined()
  expect(firstJsonSchemaIssue(widgetManifestSchema, { title: "Clock", view: { entry: "view.js" } })).toBeUndefined()
  for (const value of [
    { title: "Empty" },
    { title: "Legacy document", view: { entry: "index.html" } },
    { title: "Backend script", view: { entry: "data.js" } },
    { title: "Clock", view: { entry: "view.js" }, on: {} },
    { title: "Clock", view: { entry: "view.js" }, on: { visible: {} } },
    { title: "Clock", view: { entry: "view.js" }, on: { schedule: [{ cron: "*/5 * * * *", timezone: "UTC" }] } },
    { ...definition, on: { manual: {} } },
    { ...definition, on: { unknown: {} } },
    { ...definition, on: { visible: { interval: "five minutes" } } },
    { ...definition, on: { schedule: [{ cron: "0 0 * * * *", timezone: "UTC" }] } },
    { ...definition, snippets: {} },
    { ...definition, use: [] },
    { ...definition, omit: [] },
    { ...definition, loader: { url: "/partial" } },
    { ...definition, loader: { type: "history", queries: { feed: { type: "latest", orderBy: "publishedAt" } } } },
    { ...definition, data: { script: "data.js" } },
    { ...definition, loader: { type: "custom", load: "data.js" } },
    { ...definition, loader: { type: "custom", load: "../data.ts#load" } },
    { ...definition, loader: { type: "json", url: "/quote", fields: { price: "last" } }, view: { preset: "live-card", query: "feed" } },
  ]) expect(firstJsonSchemaIssue(widgetManifestSchema, value)).toBeDefined()
})

it("keeps instance capabilities in Widget views and validates local action exports", () => {
  const params = { cards: { type: "liveCards", title: "Cards", default: { type: "board" } } }
  const actions = { increment: "./local/counter.ts#increment" }
  const widget = { title: "Counter", params, actions, view: { entry: "view.js" } }
  expect(firstJsonSchemaIssue(widgetManifestSchema, widget)).toBeUndefined()
  expect(firstJsonSchemaIssue(widgetManifestSchema, { ...widget, actions: { increment: "../other.ts#x" } })).toBeDefined()
  expect(firstJsonSchemaIssue(widgetManifestSchema, { ...widget, view: { preset: "live-card" } })).toBeDefined()
  expect(firstJsonSchemaIssue(widgetManifestSchema, { title: "Words", loader: { type: "custom", load: "./words.js#load" }, view: { preset: "word-cloud" } })).toBeDefined()
})
