import { readFile } from "node:fs/promises"
import { describe, expect, it } from "vitest"
import {
  actionManifestSchema,
  firstJsonSchemaIssue,
  insightManifestSchema,
  paramsSchema,
  pluginManifestSchema,
  sourceManifestSchema,
} from "./index"

describe("portable manifest schemas", () => {
  it("validates all four manifest kinds and parameter definitions", () => {
    expect(firstJsonSchemaIssue(pluginManifestSchema, { name: "Example" })).toBeUndefined()
    expect(firstJsonSchemaIssue(pluginManifestSchema, { name: " " })).toBeDefined()

    expect(firstJsonSchemaIssue(actionManifestSchema, {
      description: "Run",
      inputSchema: { type: "object" },
      outputSchema: { type: "object" },
    })).toBeUndefined()
    expect(firstJsonSchemaIssue(actionManifestSchema, {
      description: "Run",
      inputSchema: [],
      outputSchema: { type: "object" },
    })).toBeDefined()

    expect(firstJsonSchemaIssue(insightManifestSchema, {
      title: "Feed",
      view: { preset: "live-card", query: "feed" },
      data: { queries: { feed: { type: "latest", limit: 20 } } },
    })).toBeUndefined()
    expect(firstJsonSchemaIssue(insightManifestSchema, {
      data: { queries: { feed: { type: "latest", limit: 0 } } },
    })).toBeDefined()

    expect(firstJsonSchemaIssue(sourceManifestSchema, {
      title: "Feed",
      color: "slate",
      feeds: { latest: { loader: { type: "rss", url: "https://example.com/feed" } } },
    })).toBeUndefined()
    expect(firstJsonSchemaIssue(sourceManifestSchema, {
      title: "Feed",
      color: "slate",
      feeds: { latest: {} },
    })).toBeDefined()

    expect(firstJsonSchemaIssue(paramsSchema, {
      limit: { type: "number", title: "Limit", default: 10 },
    })).toBeUndefined()
    expect(firstJsonSchemaIssue(paramsSchema, {
      limit: { type: "number", title: "Limit", default: "ten" },
    })).toBeDefined()
  })

  it("accepts complete info entries and rejects detached annotation declarations", () => {
    const source = (extra: object) => ({ title: "Feed", color: "slate", feeds: { feed: { loader: { type: "rss", url: "https://example.com/feed" }, ...extra } } })
    expect(firstJsonSchemaIssue(sourceManifestSchema, source({ metadata: { id: "test:playlist:1", name: "Playlist", icon: "/cover", info: { artists: [{ name: "Alice" }], available: false } } }))).toBeUndefined()
    for (const extra of [
      { metadata: { title: [{ field: "author.name", text: "Alice" }] } },
      { metadata: { info: { author: { value: "Alice", icon: "/avatar" } } } },
      { loader: { type: "rss", url: "https://example.com/feed", annotation: "Duplicate" } },
      { loader: { type: "json", url: "https://example.com/feed", fields: { info: { author: { icon: "avatar" } } } } },
    ]) expect(firstJsonSchemaIssue(sourceManifestSchema, source(extra))).toBeDefined()
  })

  it("validates transforms in scalar and grouped fields", () => {
    const source = (fields: object) => ({
      title: "Feed",
      color: "slate",
      feeds: { latest: { loader: { type: "json", url: "https://example.com", fields } } },
    })
    expect(firstJsonSchemaIssue(sourceManifestSchema, source({
      title: { select: "title", transform: ["strip_html", { op: "truncate", length: 80 }] },
      stats: { views: { select: "views", transform: "parse_compact_number" } },
    }))).toBeUndefined()
    for (const fields of [
      { title: { transform: "unknown" } },
      { stats: { views: { transform: { op: "truncate", length: -1 } } } },
    ]) {
      expect(firstJsonSchemaIssue(sourceManifestSchema, source(fields))).toBeDefined()
    }
  })

  it("keeps skill examples compatible with their published schemas", async () => {
    const examples = new URL("../../../../skills/newsnext-sdk/references/examples/", import.meta.url)
    const manifests = [
      [sourceManifestSchema, "rss-source/example.json"],
      [sourceManifestSchema, "json-source/example.json"],
      [sourceManifestSchema, "html-source/example.json"],
      [insightManifestSchema, "word-cloud-insight/insight.json"],
      [insightManifestSchema, "custom-html-insight/insight.json"],
    ] as const

    for (const [schema, path] of manifests) {
      const value: unknown = JSON.parse(await readFile(new URL(path, examples), "utf8"))
      expect(firstJsonSchemaIssue(schema, value), path).toBeUndefined()
    }
  })
})
