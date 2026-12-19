import { describe, expect, it } from "bun:test"
import { runtime } from "../../test/runtime"
import { resolveSourceField } from "../source-url"
import { extractHtml } from "./html"
import { extractJson } from "./json"
import { validateNewsItems } from "./result"

const url = "https://example.test/feed"
const context = {
  requestUrl: url,
  resolveField: (value: unknown, path: readonly string[]) => resolveSourceField(value, path, url),
}

describe("explicit item IDs", () => {
  it("extracts JSON IDs including zero and leaves opaque strings untouched", () => {
    const result = extractJson([
      { id: "/opaque#reply", title: "Opaque", url: "/post" },
      { id: 0, title: "Zero", url: "/other" },
      { title: "Missing", url: "/missing" },
    ], { fields: { id: "id", title: "title", url: "url" } }, context)
    expect(result.items.map(item => item.id)).toEqual(["/opaque#reply", "0", undefined])
    expect(result.items[0]?.url).toBe("https://example.test/post")
  })

  it("extracts HTML IDs without applying URL resolution", () => {
    const result = extractHtml(`<article data-id="/opaque#reply"><a href="/post">Post</a></article>`, { items: "article", fields: {
      id: { select: "", attr: "data-id" },
      title: "a",
      url: { select: "a", attr: "href" },
    } }, context, runtime)
    expect(result.items[0]).toMatchObject({ id: "/opaque#reply", url: "https://example.test/post" })
  })

  it("accepts opaque string IDs and rejects invalid explicit IDs", () => {
    const item = { title: ["Post"], url: "https://example.test/post" }
    expect(validateNewsItems([{ ...item, id: "/opaque#reply" }])[0]?.id).toBe("/opaque#reply")
    for (const id of [" ", 1, false]) {
      expect(() => validateNewsItems([{ ...item, id }])).toThrow(".id")
    }
    for (const id of ["", null, undefined]) {
      expect(validateNewsItems([{ ...item, id }])[0]).not.toHaveProperty("id")
    }
  })
})
