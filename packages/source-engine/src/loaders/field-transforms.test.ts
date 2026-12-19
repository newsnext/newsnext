import { feedConfigSchema, firstJsonSchemaIssue } from "@newsnext/sdk/schemas"
import { describe, expect, it } from "bun:test"
import { resolveSource } from "../../test/runtime"

function feedWithTransform(transform: unknown) {
  return {
    network: [],
    loader: {
      type: "json",
      url: "https://example.com/items",
      fields: { title: { select: "title", transform }, url: "url" },
    },
  }
}

describe("field transform validation", () => {
  it("accepts single operations and pipelines of up to 16 steps", () => {
    for (const value of [
      "first_line",
      { op: "date_to_ms", format: "yyyy年MM月dd日", timezone: "Asia/Shanghai" },
      { op: "timestamp_precision", milliseconds: 60_000 },
      ["strip_html", { op: "truncate", length: 100 }],
      Array.from({ length: 16 }).fill("first_line"),
    ]) {
      expect(firstJsonSchemaIssue(feedConfigSchema, feedWithTransform(value))).toBeUndefined()
    }
  })

  it("rejects invalid operations, arguments and pipeline lengths", () => {
    for (const value of [
      "unknown",
      [],
      Array.from({ length: 17 }).fill("first_line"),
      { op: "timestamp_precision", milliseconds: 0 },
      { op: "truncate", length: -1 },
      { op: "normalize_lines", spacing: 5 },
      { op: "regex_extract", pattern: "x", group: 100 },
      { op: "append", value: "x", extra: true },
    ]) {
      expect(firstJsonSchemaIssue(feedConfigSchema, feedWithTransform(value))).toBeDefined()
    }
  })

  it("checks regex safety when compiling a Source field", () => {
    function compile(pattern: string) {
      return resolveSource("example", {
        title: "Example",
        color: "blue",
        feeds: [{ id: "latest", ...feedWithTransform({ op: "regex_extract", pattern, group: 1 }) }],
      })
    }
    expect(() => compile("^.*[>›]\\s*(.+)$")).not.toThrow()
    expect(() => compile("(a+)+$")).toThrow(/fields\.title.*Nested quantified groups/)
  })
})
