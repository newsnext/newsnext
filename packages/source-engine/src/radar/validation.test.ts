import type { SourceManifest } from "@newsnext/sdk/source"
import { describe, expect, it } from "vitest"
import { resolveSource } from "../../test/runtime"

const params = {
  sort: {
    type: "select" as const,
    title: "Sort",
    values: [{ label: "Hot", value: "hot" }, { label: "New", value: "new" }],
    default: "hot",
  },
  count: { type: "number" as const, title: "Count", min: 1, max: 10, default: 5 },
  username: { type: "text" as const, title: "Username", default: "example", validate: { regex: "^[a-z]+$" } },
}

function source(patch: Record<string, string>, inherited = false): SourceManifest {
  return {
    title: "Example",
    color: "blue",
    defaults: inherited ? { params } : undefined,
    feeds: { latest: {
      params: inherited ? undefined : params,
      loader: { type: "rss", url: "https://example.com/feed" },
      radar: [{ id: "latest", match: { hosts: ["example.com"] }, patch: { params: patch } }],
    } },
  }
}

describe("radar parameter validation", () => {
  it("rejects undeclared names even for dynamic values or a Feed without params", () => {
    for (const value of ["hot", "{{ scope.path.sort }}"]) {
      expect(() => resolveSource("example", source({ srot: value }))).toThrow("example:latest.radar.0.patch.params.srot references an undeclared Feed parameter")
    }
    const manifest = source({ sort: "hot" })
    delete manifest.feeds.latest!.params
    expect(() => resolveSource("example", manifest)).toThrow("undeclared Feed parameter")
  })

  it("validates literal values against select, numeric and text constraints", () => {
    const invalidPatches: Record<string, string>[] = [{ sort: "hots" }, { count: "11" }, { username: "123" }]
    for (const patch of invalidPatches) {
      expect(() => resolveSource("example", source(patch))).toThrow(/example:latest\.radar\.0\.patch\.params\./)
    }
    expect(() => resolveSource("example", source({ sort: "new", count: "2", username: "alice" }))).not.toThrow()
  })

  it("uses inherited parameter definitions and defers dynamic values to matching", () => {
    expect(() => resolveSource("example", source({ sort: "new" }, true))).not.toThrow()
    expect(() => resolveSource("example", source({ sort: "hots" }, true))).toThrow("patch.params.sort")
    expect(() => resolveSource("example", source({ sort: "{{ scope.path.sort }}" }))).not.toThrow()
    const manifest = source({})
    const feed = manifest.feeds.latest!
    feed.radar![0]!.patch!.params = { sort: { type: "query", key: "sort" } }
    expect(() => resolveSource("example", manifest)).not.toThrow()
  })
})
