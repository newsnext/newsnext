import { createFetch } from "@newsnext/sdk/fetch"
import { describe, expect, it } from "bun:test"
import { resolveSource, validateFeedLoaderOutput, unexpectedExec } from "../test/runtime"
import { resolveFeedMetadata } from "./feed/metadata"
import { toFeedDescriptor } from "./request"
import { parseSourceBaseUrl, resolveSourceUrl } from "./source-url"

describe("source base URL", () => {
  it("accepts absolute HTTP(S) URLs and rejects unsafe bases", () => {
    expect(parseSourceBaseUrl("https://example.com/news/", "test.baseUrl"))
      .toBe("https://example.com/news/")
    expect(() => parseSourceBaseUrl("/news", "test.baseUrl"))
      .toThrow("test.baseUrl must be an absolute HTTP(S) URL")
    expect(() => parseSourceBaseUrl("file:///news", "test.baseUrl"))
      .toThrow("test.baseUrl must be an absolute HTTP(S) URL without credentials")
    expect(() => parseSourceBaseUrl("https://user:secret@example.com", "test.baseUrl"))
      .toThrow("test.baseUrl must be an absolute HTTP(S) URL without credentials")
  })
  it("resolves only completed root-relative URLs", () => {
    expect(resolveSourceUrl("/items", "https://example.com/news/")).toBe("https://example.com/items")
    expect(resolveSourceUrl("//cdn.example.com/items", "https://example.com/")).toBe("https://cdn.example.com/items")
    expect(resolveSourceUrl("items", "https://example.com/news/")).toBe("items")
    expect(resolveSourceUrl("../items", "https://example.com/news/")).toBe("../items")
    expect(resolveSourceUrl("https://other.example/items", undefined)).toBe("https://other.example/items")
    expect(() => resolveSourceUrl("/items", undefined)).toThrow("requires source.baseUrl")
  })

  it("keeps metadata templates literal until their final parameters are rendered", () => {
    const definition = {
      title: "Example",
      color: "blue",
      baseUrl: "https://example.com/news/",
      feeds: [{ id: "latest", network: [], params: { home: { type: "text", title: "Home", default: "/users/alice" } }, metadata: { url: "{{ feed.params.home }}" }, loader: { type: "json", url: "/api", fields: { title: "title", url: "url" } } }],
    }
    const feed = resolveSource("example", definition).feeds.latest!
    const descriptor = toFeedDescriptor("example:latest", feed)
    expect(descriptor).not.toHaveProperty("baseUrl")
    expect(descriptor.source.baseUrl).toBe("https://example.com/news/")
    expect(descriptor.metadata.url).toBe("{{ feed.params.home }}")
    expect(resolveFeedMetadata(descriptor, { home: "/users/bob" }).url).toBe("https://example.com/users/bob")
    expect(definition.feeds[0]!.metadata.url).toBe("{{ feed.params.home }}")
    expect(() => resolveSource("example", { ...definition, feeds: [{ ...definition.feeds[0], baseUrl: "https://other.example/" }] })).toThrow("baseUrl")
  })

  it("resolves request and declared URL fields after their complete templates and transforms", async () => {
    const requests: string[] = []
    const feed = resolveSource("example", {
      title: "Example",
      color: "blue",
      baseUrl: "https://example.com/",
      feeds: [{ id: "latest", network: [], params: { endpoint: { type: "text", title: "Endpoint", default: "/api/items" } }, loader: { type: "json", url: "{{ feed.params.endpoint }}", query: { q: "/literal" }, fields: {
        title: "title",
        url: { select: "path", transform: { op: "append", value: "?from=source" }, template: "/{{ field.value }}" },
        content: { text: "text", pictures: "pictures" },
        info: { note: "text" },
      } } }],
    }).feeds.latest!
    const signal = new AbortController().signal
    const fetch = createFetch({ signal, fetch: async (input) => {
      requests.push(new Request(input).url)
      return Response.json([{ title: "Post", path: "posts/1", text: "/literal", pictures: ["/cover.png", "image.png"] }])
    } })
    const output = await feed.loader({ endpoint: "/api/news" }, { fetch, exec: unexpectedExec, secrets: {}, signal })
    expect(requests).toEqual(["https://example.com/api/news?q=%2Fliteral"])
    expect(output.items[0]).toMatchObject({ url: "https://example.com/posts/1?from=source", content: { text: "/literal", pictures: ["https://example.com/cover.png", "image.png"] }, info: { note: "/literal" } })
    await feed.loader({ endpoint: "//other.example/api" }, { fetch, exec: unexpectedExec, secrets: {}, signal })
    expect(requests).toEqual(["https://example.com/api/news?q=%2Fliteral", "https://other.example/api?q=%2Fliteral"])
  })

  it.each(["json", "html"] as const)("ignores URLs in discarded %s rows and unnamed optional entities", async (type) => {
    const json = type === "json"
    const feed = resolveSource("example", {
      title: "Example",
      color: "blue",
      feeds: [{ id: "latest", network: [], loader: {
        type,
        url: "https://example.com/api",
        items: json ? "items" : "article",
        fields: {
          title: json ? "title" : "h2",
          url: json ? "url" : { select: "a.post", attr: "href" },
          info: { author: { name: json ? "author" : ".author", url: json ? "authorUrl" : { select: "a.author", attr: "href" } } },
        },
      } }],
    }).feeds.latest!
    const signal = new AbortController().signal
    const fetch = createFetch({ signal, fetch: async () => new Response(json
      ? JSON.stringify({ items: [{ title: "", url: "/discarded" }, { title: "Post", url: "https://example.com/post", authorUrl: "/unnamed" }] })
      : "<article><a class='post' href='/discarded'></a></article><article><h2>Post</h2><a class='post' href='https://example.com/post'></a><a class='author' href='/unnamed'></a></article>") })
    const output = await feed.loader({}, { fetch, signal, exec: unexpectedExec, secrets: {} })
    expect(output.items).toEqual([{ title: ["Post"], url: "https://example.com/post" }])
  })

  it("preserves every URL-bearing news item field", () => {
    const output = validateFeedLoaderOutput({
      items: [{
        title: ["Item"],
        url: "/item",
        mark: { src: "/mark.png", label: "Hot" },
        content: {
          text: "Preview",
          pictures: [
            "/preview.png",
            "/preview-2.png",
          ],
        },
        info: {
          author: {
            name: "Author",
            url: "/authors/author",
          },
          feed: {
            name: "Feed",
            icon: "/icon.png",
            url: "/source",
          },
        },
      }],
    })
    expect(output.items[0]).toMatchObject({
      url: "/item",
      info: {
        author: {
          name: "Author",
          url: "/authors/author",
        },
        feed: {
          name: "Feed",
          icon: "/icon.png",
          url: "/source",
        },
      },
      mark: {
        src: "/mark.png",
      },
      content: {
        pictures: [
          "/preview.png",
          "/preview-2.png",
        ],
      },
    })
  })
})
