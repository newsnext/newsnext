import { createFetch } from "@newsnext/sdk/fetch"
import { describe, expect, it } from "bun:test"
import { runtime } from "../../test/runtime"
import { resolveSourceField } from "../source/base-url"
import { loadHtml } from "./html"
import { loadJson } from "./json"
import { validateNewsItems } from "./result"

const url = "https://example.test/feed"
const context = (body: string) => ({
  fetch: createFetch({ fetch: async () => new Response(body) }),
  resolveField: (value: unknown, path: readonly string[]) => resolveSourceField(value, path, url),
})

describe("explicit item IDs", () => {
  it("extracts JSON IDs including zero and leaves opaque strings untouched", async () => {
    const result = await loadJson({ url, fields: { id: "id", title: "title", url: "url" } }, context(JSON.stringify([
      { id: "/opaque#reply", title: "Opaque", url: "/post" },
      { id: 0, title: "Zero", url: "/other" },
      { title: "Missing", url: "/missing" },
    ])), runtime.extractHtml)
    expect(result.items.map(item => item.id)).toEqual(["/opaque#reply", "0", undefined])
    expect(result.items[0]?.url).toBe("https://example.test/post")
  })

  it("extracts HTML IDs without applying URL resolution", async () => {
    const result = await loadHtml({ url, items: "article", fields: {
      id: { select: "", attr: "data-id" },
      title: "a",
      url: { select: "a", attr: "href" },
    } }, context(`<article data-id="/opaque#reply"><a href="/post">Post</a></article>`), runtime)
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
