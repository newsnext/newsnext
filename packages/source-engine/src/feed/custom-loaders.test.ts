import type { FeedLoaderContext } from "@newsnext/sdk/source"
import type { FeedExecutionContext } from "../types"
import { createFetch } from "@newsnext/sdk/fetch"
import { loadHtml, loadJson, loadRss } from "@newsnext/sdk/source"
import { describe, expect, it, vi } from "vitest"
import { resolveSource } from "../../test/runtime"

function source(load: (params: Record<string, unknown>, context: FeedLoaderContext) => Promise<import("@newsnext/sdk/models").FeedLoaderOutput>) {
  return resolveSource("example", { baseUrl: "https://example.test/", title: "Example", color: "blue", feeds: [{
    id: "feed",

    capabilities: { network: ["example.test"] },
    params: { category: { type: "text", title: "Category", default: "News" } },
    loader: { type: "custom", load },
  }] }).feeds.feed!
}

function context(fetch: typeof globalThis.fetch, signal = new AbortController().signal): FeedExecutionContext {
  return { fetch: createFetch({ fetch, signal, retry: 0 }), secrets: {}, signal }
}

describe("custom loader composition", () => {
  it("resolves concrete helper requests and supports explicit custom result URLs", async () => {
    const requests: string[] = []
    const feed = source(async (_params, ctx) => {
      const result = await loadJson({ url: "/json", fields: { title: "title", url: "url" } }, ctx)
      return { items: [...result.items, { title: "Explicit", url: ctx.resolveUrl("/explicit") }, { title: "Literal", url: "/literal" }] }
    })
    const output = await feed.loader({}, context(async (input) => {
      requests.push(new Request(input).url)
      return Response.json([{ title: "Declared", url: "/declared" }])
    }))
    expect(requests).toEqual(["https://example.test/json"])
    expect(output.items.map(item => item.url)).toEqual(["https://example.test/declared", "https://example.test/explicit", "/literal"])
  })

  it.each(["json", "html"] as const)("keeps plain and HTML output modes distinct when %s fields reuse a template object", async (type) => {
    const execution = context(async () => type === "json"
      ? Response.json([{ text: "<em>literal</em>", url: "/post" }])
      : new Response("<article><p>&lt;em&gt;literal&lt;/em&gt;</p><a href='/post'></a></article>"))
    const feed = source(async (_params, ctx) => {
      if (type === "json") {
        const shared = { select: "text", template: "<b>{{ field.value }}</b>" }
        return loadJson({ url: "https://example.test/json", fields: { title: shared, url: "url", content: { html: shared } } }, ctx)
      }
      const shared = { select: "p", template: "<b>{{ field.value }}</b>" }
      return loadHtml({ url: "https://example.test/html", items: "article", fields: { title: shared, url: { select: "a", attr: "href" }, content: { html: shared } } }, ctx)
    })
    const output = await feed.loader({}, execution)
    expect(output.items[0]?.title).toEqual(["<b><em>literal</em></b>"])
    expect(output.items[0]?.content?.markdown).toBe("**&lt;em&gt;literal&lt;/em&gt;**")
  })

  it("combines JSON, HTML and RSS in one execution with shared params, signal and credentials", async () => {
    const requests: string[] = []
    const execution = context(vi.fn(async (input) => {
      const request = new Request(input)
      requests.push(request.url)
      if (request.url.endsWith("/json")) return Response.json([{ title: "JSON", url: "/json-post" }])
      if (request.url.endsWith("/html")) return new Response("<article><a href=\"/html-post\">HTML</a></article>")
      return new Response("<rss><channel><item><title>RSS</title><link>https://example.test/rss-post</link></item></channel></rss>")
    }))
    const feed = source(async (params, ctx) => {
      expect(ctx.fetch).toBe(execution.fetch)
      expect(ctx.signal).toBe(execution.signal)
      expect(ctx.secrets).toBe(execution.secrets)
      ctx.secrets.token = "updated"
      const json = await loadJson({
        url: "https://example.test/json",
        fields: { title: { select: "title", template: "{{ feed.params.category }}: {{ field.value }}" }, url: "url" },
      }, ctx)
      const html = await loadHtml({ url: "https://example.test/html", items: "article", fields: { title: "a", url: { select: "a", attr: "href" } } }, ctx)
      const rss = await loadRss("https://example.test/rss", ctx)
      return { items: [...json.items, ...html.items, ...rss.items], metadata: { title: String(params.category) } }
    })
    const output = await feed.loader({ category: "News" }, execution)
    expect(output.items.map(item => item.title)).toEqual([["News: JSON"], ["HTML"], ["RSS"]])
    expect(output.items.map(item => item.url)).toEqual(["https://example.test/json-post", "https://example.test/html-post", "https://example.test/rss-post"])
    expect(requests).toEqual(["https://example.test/json", "https://example.test/html", "https://example.test/rss"])
    expect(execution.secrets.token).toBe("updated")
  })

  it("keeps concurrent executions isolated when callers reuse an input context", async () => {
    const execution = context(vi.fn(async () => Response.json([{ title: "Post", url: "/post" }])))
    const feed = source(async (_params, ctx) => {
      expect(Object.keys(ctx).sort()).toEqual(["fetch", "resolveUrl", "secrets", "signal"])
      return loadJson({ url: "https://example.test/json", fields: { title: { template: "{{ feed.params.category }}" }, url: "url" } }, ctx)
    })
    const outputs = await Promise.all([
      feed.loader({ category: "First" }, execution),
      feed.loader({ category: "Second" }, execution),
    ])
    expect(outputs.map(output => output.items[0]?.title)).toEqual([["First"], ["Second"]])
  })

  it.each([false, true])("releases the loader runtime after completion (failure=%s)", async (fail) => {
    let captured: FeedLoaderContext | undefined
    const fetch = vi.fn()
    const feed = source(async (_params, ctx) => {
      captured = ctx
      if (fail) throw new Error("Failed")
      return { items: [{ title: "Post", url: "/post" }] }
    })
    const pending = feed.loader({}, context(fetch))
    if (fail) await expect(pending).rejects.toThrow("Failed")
    else await pending
    await expect(loadJson({ url: "https://example.test/json", fields: { title: "title", url: "url" } }, captured!)).rejects.toThrow("active Source execution context")
    expect(fetch).not.toHaveBeenCalled()
  })

  it("passes the bound fetch and signal to custom requests", async () => {
    const execution = context(vi.fn())
    const feed = source(async (_params, ctx) => loadJson({
      url: "https://example.test/json",
      fields: { title: "title", url: "url" },
      request: async ({ fetch, signal, url }) => {
        expect(fetch).toBe(execution.fetch)
        expect(signal).toBe(execution.signal)
        expect(url).toBe("https://example.test/json")
        return Response.json([{ title: "Post", url: "/post" }])
      },
    }, ctx))
    expect((await feed.loader({}, execution)).items[0]?.url).toBe("https://example.test/post")
  })

  it("validates extraction before a dynamically configured loader performs I/O", async () => {
    const fetch = vi.fn()
    const feed = source(async (_params, ctx) => loadJson({
      url: "https://example.test/json",
      fields: { title: "constructor", url: "url" },
    }, ctx))
    await expect(feed.loader({}, context(fetch))).rejects.toThrow("not allowed")
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each(["loadJson", "loadHtml", "loadRss"] as const)("rejects undeclared hosts before %s performs I/O", async (method) => {
    const fetch = vi.fn()
    const feed = source(async (_params, ctx) => method === "loadRss"
      ? loadRss("https://other.test/feed", ctx)
      : ({ loadJson, loadHtml })[method]({ url: "https://other.test/feed", fields: { title: "title", url: "url" } }, ctx))
    await expect(feed.loader({}, context(fetch))).rejects.toThrow("undeclared host")
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each(["loadJson", "loadHtml", "loadRss"] as const)("rejects cancellation before %s performs I/O", async (method) => {
    const fetch = vi.fn()
    const controller = new AbortController()
    controller.abort(new Error("Stopped"))
    const feed = source(async (_params, ctx) => method === "loadRss"
      ? loadRss("https://example.test/feed", ctx)
      : ({ loadJson, loadHtml })[method]({ url: "https://example.test/feed", fields: { title: "title", url: "url" } }, ctx))
    await expect(feed.loader({}, context(fetch, controller.signal))).rejects.toThrow("Stopped")
    expect(fetch).not.toHaveBeenCalled()
  })
})
