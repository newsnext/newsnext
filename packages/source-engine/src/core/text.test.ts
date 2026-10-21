import { sourceText } from "@newsnext/sdk/models"
import { describe, expect, it } from "vitest"
import { resolveProvider } from "../provider"
import { createSourceFetch } from "../request/fetch"
import { renderSourceLoaderResult, validateSourceLoaderOutput } from "./loader-result"
import { compileText, defaultAnnotation, normalizeSourceText, renderText, resolveAnnotation } from "./text"

const item = { title: "Post", url: "https://example.com/post", author: { name: "Reposted author" }, attributes: { topic: "Tech", count: 0, flag: false } }

describe("generated Source text", () => {
  it("resolves annotation references before returning or caching the result", () => {
    const references = [{ field: "author.name" }, { field: "attributes.topic" }, { field: "attributes.count" }, { field: "attributes.flag" }, { field: "attributes.missing" }]
    const rendered = renderText(compileText(references, "annotation"), item)
    expect(rendered).toEqual([
      { field: "author.name", text: "Reposted author" },
      { field: "attributes.topic", text: "Tech" },
      { field: "attributes.count", text: "0" },
      { field: "attributes.flag", text: "false" },
    ])
    expect(normalizeSourceText(rendered)).toEqual(rendered)
    expect(sourceText(rendered)).toBe("Reposted author · Tech · 0 · false")
    expect(defaultAnnotation(item)).toEqual(rendered)
    expect(renderText(compileText([], "annotation"), item)).toEqual([])
    expect(renderText(compileText("", "annotation"), item)).toBe("")
    expect(resolveAnnotation([{ field: "author.name", text: "Explicit" }], item)).toEqual([{ field: "author.name", text: "Explicit" }])
    expect(resolveAnnotation([{ field: "author.name", text: "" }], item)).toEqual([])
    expect(() => normalizeSourceText(references)).toThrow("Invalid Source text")
  })

  it.each(["json", "html"] as const)("generates a %s card title from the response owner and annotations from each item", async (type) => {
    const fetch = createSourceFetch().extend({ fetch: async () => new Response(type === "json"
      ? JSON.stringify({ owner: "Account owner", items: [item] })
      : "<h1>Account owner</h1><article><a href=\"/post\">Post</a><b>Reposted author</b></article>", { headers: { "content-type": type === "json" ? "application/json" : "text/html" } }) })
    const definition = type === "json"
      ? {
          type,
          url: "/feed",
          items: "items",
          metadata: { title: [{ field: "author.name", text: "owner" }, "Latest / posts"] },
          fields: { title: "title", url: "url", author: { name: "author.name" } },
          annotation: [{ field: "author.name" }, "Item"],
        }
      : {
          type,
          url: "/feed",
          items: "article",
          metadata: { title: [{ field: "author.name", text: "h1" }, "Latest / posts"] },
          fields: { title: "a", url: { select: "a", attr: "href" }, author: { name: "b" } },
          annotation: [{ field: "author.name" }, "Item"],
        }
    const { sources } = resolveProvider("test", { title: "Test", color: "blue", defaults: { baseUrl: "https://example.com/" }, sources: { feed: { loader: definition } } })
    const result = await sources.feed!.loader({}, { fetch, signal: new AbortController().signal })
    expect(result.metadata?.title).toEqual([{ field: "author.name", text: "Account owner" }, { text: "Latest / posts" }])
    expect(sourceText(result.metadata?.title)).toBe("Account owner · Latest / posts")
    expect(result.annotations).toEqual([[{ field: "author.name", text: "Reposted author" }, { text: "Item" }]])
    expect(result.items[0]?.author?.name).toBe("Reposted author")
  })

  it("generates default annotations and resolves formatter references in the same engine", async () => {
    const result = validateSourceLoaderOutput({ items: [item, { ...item, author: { name: "Another author" } }] })
    const defaults = await renderSourceLoaderResult(result, undefined)
    expect(defaults.annotations).toEqual(result.items.map(defaultAnnotation))
    for (const formatter of [
      () => [{ field: "author.name" }],
      Object.assign(() => [], { formatItems: async () => [[{ field: "author.name" }], [{ field: "author.name" }]] }),
    ]) {
      expect((await renderSourceLoaderResult(result, formatter)).annotations).toEqual([
        [{ field: "author.name", text: "Reposted author" }],
        [{ field: "author.name", text: "Another author" }],
      ])
    }
    expect((await renderSourceLoaderResult(result, compileText([], "annotation"))).annotations).toEqual([[], []])
  })

  it("rejects unresolved title references at each producer boundary", () => {
    const title = [{ field: "author.name" }]
    const provider = { title: "Test", color: "blue", sources: { feed: { metadata: { title }, loader: { type: "rss", url: "https://example.com/feed" } } } }
    expect(() => resolveProvider("test", provider)).toThrow()
    for (const type of ["json", "html"]) {
      expect(() => resolveProvider("test", { ...provider, sources: { feed: { loader: { type, url: "https://example.com/feed", fields: { title: "a", url: "a" }, metadata: { title } } } } })).toThrow()
    }
    expect(() => validateSourceLoaderOutput({ items: [item], metadata: { title } })).toThrow("Invalid Source text")
    expect(() => resolveProvider("test", { ...provider, sources: { feed: { loader: { type: "rss", url: "https://example.com/feed" }, radar: [{ id: "profile", match: { hosts: ["example.com"] }, patch: { metadata: { title } } }] } } })).toThrow()
  })
})
