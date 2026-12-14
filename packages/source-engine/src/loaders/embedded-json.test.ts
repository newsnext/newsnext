import type { EmbeddedJsonOptions } from "@newsnext/sdk/models"
import { describe, expect, it } from "bun:test"
import { runtime } from "../../test/runtime"
import { parseEmbeddedJson } from "./embedded-json"

describe("parseEmbeddedJson with Go extraction", () => {
  const parse = (html: string, options: EmbeddedJsonOptions) => parseEmbeddedJson(html, options, runtime.extractHtml)

  it("parses nested JSON and preserves literal script text", () => {
    const value = { text: "中文 &quot; <b>title</b>", items: [{ createdAt: "2026-10-09T11:42:37Z" }] }
    expect(parse(`<html><script id="data" type="application/json">${JSON.stringify(value)}</script></html>`, { select: "script#data" })).toEqual(value)
  })

  it("reads decoded JSON attributes and selects the first matching element", () => {
    expect(parse("<div data-json=\"{&quot;value&quot;:42}\"></div><div data-json=\"invalid\"></div>", { select: "[data-json]", attr: "data-json" })).toEqual({ value: 42 })
  })

  it("handles large data and arbitrary JSON root values", () => {
    const value = { padding: "x".repeat(500_000), items: [{ id: 1 }] }
    expect(parse(`<script>${JSON.stringify(value)}</script>`, { select: "script" })).toEqual(value)
    for (const root of [null, 42, "text", [1, 2], true, false]) {
      expect(parse(`<script>${JSON.stringify(root)}</script>`, { select: "script" })).toEqual(root)
    }
    expect(parse(`<script>1e400</script>`, { select: "script" })).toBe(Infinity)
    expect(parse(`<script>{"text":"\\ud800"}</script>`, { select: "script" })).toEqual({ text: "\uD800" })
  })

  it("reports missing, empty, or invalid data without evaluating JavaScript", () => {
    expect(() => parse("", { select: " " })).toThrow("requires a CSS selector")
    expect(() => parse("<div></div>", { select: "script" })).toThrow("element not found")
    expect(() => parse("<script> </script>", { select: "script" })).toThrow("content is empty")
    expect(() => parse("<div></div>", { select: "div", attr: "data-json" })).toThrow("content is empty")
    expect(() => parse("<script>window.state = {\"value\":1}</script>", { select: "script" })).toThrow("Invalid embedded JSON")
  })

  it.each(["\uFEFF", "\u00A0", "\u2003"])("preserves invalid JSON whitespace %j", (space) => {
    expect(() => parse(`<script>${space}{"value":1}${space}</script>`, { select: "script" })).toThrow("Invalid embedded JSON")
    expect(() => parse(`<div data-json='${space}{"value":1}${space}'></div>`, { select: "div", attr: "data-json" })).toThrow("Invalid embedded JSON")
  })

  it("accepts JSON whitespace without changing the payload", () => {
    expect(parse(`<script> \n\t\r{"value":1}\n </script>`, { select: "script" })).toEqual({ value: 1 })
  })

  it("rejects literal NULs and preserves valid JSON escapes", () => {
    expect(() => parse(`<script>{"text":"\u0000"}</script>`, { select: "script" })).toThrow("Invalid embedded JSON")
    expect(() => parse(`<script>\u000042</script>`, { select: "script" })).toThrow("Invalid embedded JSON")
    expect(parse(`<script>{"text":"\\u0000"}</script>`, { select: "script" })).toEqual({ text: "\u0000" })
  })

  it("does not skip a first element with empty or invalid data", () => {
    expect(() => parse(`<script></script><script>{"value":1}</script>`, { select: "script" })).toThrow("content is empty")
    expect(() => parse(`<script>invalid</script><script>{"value":1}</script>`, { select: "script" })).toThrow("Invalid embedded JSON")
    expect(() => parse(`<div class="data"></div><div class="data" data-json="42"></div>`, { select: ".data", attr: "data-json" })).toThrow("content is empty")
    expect(() => parse(`<script>42</script>`, { select: "script", attr: "" })).toThrow("content is empty")
    expect(() => parse(`<script>42</script>`, { select: "missing", attr: "" })).toThrow("element not found")
  })

  it.each(["script:first", "script:eq(0)"])("retains selector %s", (select) => {
    expect(parse(`<script>{"value":1}</script><script>invalid</script>`, { select })).toEqual({ value: 1 })
  })

  it("preserves case-sensitive text matching and selector aliases", () => {
    const html = `<script>{"value":"foo"}</script><script id="data">{"value":"Foo"}</script>`
    expect(parse(html, { select: "script:contains(Foo)" })).toEqual({ value: "Foo" })
    expect(parse(html, { select: "script:matches(#data)" })).toEqual({ value: "Foo" })
    expect(() => parse(html, { select: "script:haschild(a)" })).toThrow("haschild")
  })

  it("preserves parser-sensitive text during Go extraction", () => {
    expect(parse(`<textarea>["&amp;"]</textarea>`, { select: "textarea" })).toEqual(["&amp;"])
    expect(parse(`<table><tr><td data-json="42"></td></tr></table>`, { select: "table > tr > td", attr: "data-json" })).toBe(42)
  })
})

it("preserves extractor cancellation errors", () => {
  const failure = new Error("Extraction canceled")
  let caught: unknown
  try {
    parseEmbeddedJson("<script>42</script>", { select: "script" }, () => {
      throw failure
    })
  } catch (error) {
    caught = error
  }
  expect(caught).toBe(failure)
})
