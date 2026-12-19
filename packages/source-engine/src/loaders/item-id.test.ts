import { describe, expect, it } from "bun:test"
import { Buffer } from "node:buffer"
import type { FeedLoaderResult } from "@newsnext/sdk/models"
import { callNative } from "../../../../scripts/test-feed-host"
import { validateNewsItems } from "./result"

const url = "https://example.test/feed"
function extract(loader: object, body: string): FeedLoaderResult {
  const source = { title: "Example", color: "blue", baseUrl: url, feeds: [{ id: "feed", network: [], loader: { ...loader, url } }] }
  return callNative("parseLoader", "example", JSON.stringify(source), "example:feed", Buffer.from(body).toString("base64"), url, {})
}

describe("explicit item IDs", () => {
  it("extracts JSON IDs including zero and leaves opaque strings untouched", () => {
    const result = extract({ type: "json", fields: { id: "id", title: "title", url: "url" } }, JSON.stringify([
      { id: "/opaque#reply", title: "Opaque", url: "/post" },
      { id: 0, title: "Zero", url: "/other" },
      { title: "Missing", url: "/missing" },
    ]))
    expect(result.items.map(item => item.id)).toEqual(["/opaque#reply", "0", undefined])
    expect(result.items[0]?.url).toBe("https://example.test/post")
  })

  it("extracts HTML IDs without applying URL resolution", () => {
    const result = extract({ type: "html", items: "article", fields: {
      id: { select: "", attr: "data-id" },
      title: "a",
      url: { select: "a", attr: "href" },
    } }, `<article data-id="/opaque#reply"><a href="/post">Post</a></article>`)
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
