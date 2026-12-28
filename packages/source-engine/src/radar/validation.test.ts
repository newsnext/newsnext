import type { SourceManifest } from "@newsnext/sdk/source"
import { describe, expect, it } from "bun:test"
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
    snippets: { common: { params } },
    feeds: [{ use: inherited ? ["common"] : [], id: "latest", network: [], params: inherited ? undefined : params, loader: { type: "rss", url: "https://example.com/feed" }, radar: [{ id: "latest", match: { hosts: ["example.com"] }, patch: { params: patch } }] }],
  }
}

describe("radar parameter validation", () => {
  it.each([
    [["/users/:id("], "paths.0"],
    [["/users/:id([z-a])"], "paths.0"],
    [["/users/:id((a|b))"], "paths.0"],
    [["/users/:id(\\d*)"], "paths.0"],
    [["/users/:id((?=a)a)"], "paths.0"],
    [["/users{/:id}"], "paths.0"],
    [["/:section{-:page{-:subpage}}"], "paths.0"],
    [["/:section-postdate{-:page}"], "paths.0"],
    [["/:section{-:page(\\d+)}"], "paths.0"],
    [["/:section-:section(\\d+)?"], "paths.0"],
    [["/:section-#"], "paths.0"],
    [["/:id-:id(\\d+)"], "paths.0"],
    [["/users/:9id"], "paths.0"],
    [["/files/*9parts"], "paths.0"],
    [{ include: ["/users/:id/:id"] }, "paths.include.0"],
    [{ exclude: ["/files/:part/*part"] }, "paths.exclude.0"],
  ])("rejects invalid Radar path syntax during Source resolution", (paths, location) => {
    const manifest = source({})
    manifest.feeds[0]!.radar![0]!.match.paths = paths
    expect(() => resolveSource("example", manifest)).toThrow(`example:latest.radar.0.match.${location} has an invalid Radar path`)
  })

  it("accepts constrained parameters, wildcard segments and optional paths", () => {
    const manifest = source({})
    manifest.feeds[0]!.radar![0]!.match.paths = {
      include: [
        "/users/:id?",
        "/files/*parts",
        "/timeline/*/:feedId(\\d+)/**",
        "/**/list-:listId/**",
        "/:section-:page(\\d{1,3})",
        "/:section-:page(\\d+)?",
        "/:section-postdate-:page(\\d+)?",
      ],
      exclude: ["/users/private", "/:tid.html"],
    }
    expect(() => resolveSource("example", manifest)).not.toThrow()
  })

  it("rejects undeclared names even for dynamic values or a Feed without params", () => {
    for (const value of ["hot", "{{ radar.path.sort }}"]) {
      expect(() => resolveSource("example", source({ srot: value }))).toThrow("example:latest.radar.0.patch.params.srot references an undeclared Feed parameter")
    }
    const manifest = source({ sort: "hot" })
    delete manifest.feeds[0]!.params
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
    expect(() => resolveSource("example", source({ sort: "{{ radar.path.sort }}" }))).not.toThrow()
    const manifest = source({})
    const feed = manifest.feeds[0]!
    feed.radar![0]!.patch!.params = { sort: { type: "query", key: "sort" } }
    expect(() => resolveSource("example", manifest)).not.toThrow()
  })
})
