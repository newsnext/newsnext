import { createFetch } from "@newsnext/sdk/fetch"
import { feedText } from "@newsnext/sdk/models"
import { describe, expect, it } from "bun:test"
import { resolveSource, unexpectedExec } from "../../test/runtime"

function feed(type: "json" | "html") {
  const json = type === "json"
  return resolveSource("example", { baseUrl: "https://example.com/", title: "Example", color: "blue", feeds: [{
    id: "feed",
    network: [],

    loader: {
      type,
      url: "/feed",
      items: json ? "items" : "article",
      metadata: {
        title: [{ id: json ? "owner.id" : "h1", name: json ? "owner.name" : "h1", icon: json ? "owner.avatar" : { select: "header img", attr: "src" } }],
        id: json ? "owner.id" : "h1",
        icon: json ? "owner.avatar" : { select: "header img", attr: "src" },
      },
      fields: { title: json ? "title" : "h2", url: json ? "url" : { select: "a", attr: "href" }, info: {
        author: {
          id: json ? "author.id" : ".author",
          name: json ? "author.name" : ".author",
          icon: json ? "author.avatar" : { select: "img", attr: "src" },
        },
        price: { value: json ? "price" : ".price", text: json ? { select: "price", template: "{{ field.value }} USD" } : { select: ".price", template: "{{ field.value }} USD" } },
        internal: { value: json ? "flag" : ".flag", hidden: true },
      } },
    },
  }] }).feeds.feed!
}

describe("source information contract", () => {
  it("filters JSON rows and projects paths relative to each selected item", async () => {
    const source = resolveSource("example", { baseUrl: "https://example.com/", title: "Example", color: "blue", feeds: [{
      id: "feed",
      network: [],
      loader: {
        type: "json",
        url: "/feed",
        items: "data.posts.#(ad==~false && published==~true)#",
        fields: {
          title: "headline || title",
          url: "url",
          info: { author: "authors.0.name", count: "count || total" },
          content: { pictures: "media.#(type=='image')#.url" },
        },
      },
    }] })
    const fetch = createFetch().extend({ fetch: async () => Response.json({ data: { posts: [
      { ad: true, published: true, title: "Ad", url: "/ad" },
      { published: false, title: "Draft", url: "/draft" },
      {
        published: true,
        headline: "",
        title: "Post",
        url: "/post",
        authors: [{ name: "Alice" }],
        count: 0,
        total: 10,
        media: [{ type: "video", url: "/video" }, { type: "image", url: "/photo" }],
      },
    ] } }) })
    const result = await source.feeds.feed!.loader({}, { fetch, exec: unexpectedExec, secrets: {}, signal: new AbortController().signal })
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({
      title: ["Post"],
      url: "https://example.com/post",
      info: { author: "Alice", count: 0 },
      content: { pictures: ["https://example.com/photo"] },
    })
  })

  it("keeps JSON item inputs original and switches only item in nested collections", async () => {
    const config = { baseUrl: "https://example.com/", title: "Example", color: "blue", feeds: [{
      id: "feed",
      network: [],
      params: { owner: { type: "text", title: "Owner", default: "Owner" } },
      loader: {
        type: "json",
        url: "https://example.com/feed",
        items: "items",
        fields: {
          title: { select: "title", template: "Rendered {{ field.value }}" },
          url: "url",
          info: {
            original: { template: "{{ item.title }}" },
            artists: { items: "artists", fields: {
              name: { select: "name", transform: "normalize_whitespace", template: "{{ item.id }}:{{ field.value }}:{{ feed.params.owner }}" },
              url: { template: "{{ request.url }}#{{ item.id }}" },
            } },
          },
        },
      },
    }] }
    const fetch = createFetch().extend({ fetch: async () => Response.json({ items: [{
      title: "Original",
      url: "https://example.com/post",
      artists: [{ id: "alice", name: "  Alice   Smith  " }],
    }] }) })
    const result = await resolveSource("example", config).feeds.feed!.loader({ owner: "Owner" }, { fetch, exec: unexpectedExec, secrets: {}, signal: new AbortController().signal })
    expect(result.items[0]?.title).toEqual(["Rendered Original"])
    expect(result.items[0]?.info).toEqual({ original: "Original", artists: [{ name: "alice:Alice Smith:Owner", url: "https://example.com/feed#alice" }] })
  })

  it("uses HTML selection fallbacks before rendering the current field", async () => {
    const source = resolveSource("example", { baseUrl: "https://example.com/", title: "Example", color: "blue", feeds: [{
      id: "feed",
      network: [],
      loader: { type: "html", url: "https://example.com/feed", items: "article", fields: {
        title: { select: [".body", ".author"], transform: "normalize_whitespace", template: "{{ field.value || 'Comment' }}" },
        url: { select: "a", attr: "href" },
      } },
    }] })
    const fetch = createFetch().extend({ fetch: async () => new Response("<article><p class='body'> Hello   world </p><b class='author'>Alice</b><a href='/one'></a></article><article><b class='author'>Bob</b><a href='/two'></a></article><article><a href='/three'></a></article>") })
    const result = await source.feeds.feed!.loader({}, { fetch, exec: unexpectedExec, secrets: {}, signal: new AbortController().signal })
    expect(result.items.map(item => item.title)).toEqual([["Hello world"], ["Bob"], ["Comment"]])
  })

  it("rejects JSON metadata access to an item outside a collection", () => {
    expect(() => resolveSource("example", { baseUrl: "https://example.com/", title: "Example", color: "blue", feeds: [{
      id: "feed",
      network: [],
      loader: { type: "json", url: "https://example.com/feed", metadata: { title: { template: "{{ item.title }}" } }, fields: { title: "title", url: "url" } },
    }] })).toThrow("Template path \"item.title\" is not available")
  })

  it.each(["json", "html"] as const)("treats field and fields as ordinary info keys in %s", async (type) => {
    const json = type === "json"
    const config = { baseUrl: "https://example.com/", title: "Example", color: "blue", feeds: [{
      id: "feed",
      network: [],
      loader: {
        type,
        url: "https://example.com/feed",
        items: json ? "items" : "article",
        metadata: { info: { fields: { name: json ? "name" : "h1" } } },
        fields: { title: json ? "title" : "h2", url: json ? "url" : { select: "a", attr: "href" }, info: {
          field: json ? "value" : ".value",
          fields: { name: json ? "name" : ".name" },
          related: { items: json ? "related" : ".related", fields: { name: json ? "name" : "" } },
        } },
      },
    }] }
    const body = json
      ? JSON.stringify({ name: "Feed", items: [{ title: "Post", url: "/post", value: "Value", name: "Entity", related: [{ name: "Related" }] }] })
      : "<h1>Feed</h1><article><h2>Post</h2><a href='/post'></a><span class='value'>Value</span><span class='name'>Entity</span><span class='related'>Related</span></article>"
    const fetch = createFetch().extend({ fetch: async () => new Response(body) })
    const result = await resolveSource("example", config).feeds.feed!.loader({}, { fetch, exec: unexpectedExec, secrets: {}, signal: new AbortController().signal })
    expect(result.metadata?.info).toEqual({ fields: { name: "Feed" } })
    expect(result.items[0]?.info).toEqual({ field: "Value", fields: { name: "Entity" }, related: [{ name: "Related" }] })
  })
  it("validates JSON selectors under an info key named field before loading", () => {
    expect(() => resolveSource("example", { baseUrl: "https://example.com/", title: "Example", color: "blue", feeds: [{
      id: "feed",
      network: [],
      loader: {
        type: "json",
        url: "https://example.com/feed",
        fields: { title: "title", url: "url", info: { field: "[" } },
      },
    }] })).toThrow(/Invalid JSON selector.*info.field/)
  })
  it.each([
    [{ fields: { title: ["["], url: "url" } }, "fields.title.0"],
    [{ fields: { title: ["title", { name: "[" }], url: "url" } }, "fields.title.1.name"],
    [{ metadata: { title: ["["] } }, "metadata.title.0"],
    [{ fields: { title: "title", url: "url", info: { artists: { items: "[", fields: { name: "name" } } } } }, "fields.info.artists.items"],
    [{ metadata: { info: { artists: { items: "[", fields: { name: "name" } } } } }, "metadata.info.artists.items"],
    [{ fields: { title: "title", url: "url", info: { artists: { items: "artists", fields: { name: { select: "[" } } } } } }, "fields.info.artists.fields.name.select"],
  ])("rejects invalid JSON extraction before loading (%#)", (configuration, location) => {
    expect(() => resolveSource("example", { title: "Example", color: "blue", feeds: [{
      id: "feed",
      network: [],
      loader: { type: "json", url: "https://example.com/feed", fields: { title: "title", url: "url" }, ...configuration },
    }] })).toThrow(`Invalid JSON selector at loader.${location}`)
  })
  it.each(["json", "html"] as const)("extracts grouped information through the %s pipeline", async (type) => {
    const body = type === "json" ? JSON.stringify({ owner: { id: "owner", name: "Owner", avatar: "/owner" }, items: [{ title: "Post", url: "/post", author: { id: "alice", name: "Alice", avatar: "/alice" }, price: 0, flag: false }] }) : "<header><h1>Owner</h1><img src=\"/owner\"></header><article><h2>Post</h2><a href=\"/post\"></a><span class=\"author\">Alice</span><img src=\"/alice\"><span class=\"price\">0</span><span class=\"flag\">false</span></article>"
    const fetch = createFetch().extend({ fetch: async () => new Response(body) })
    const result = await feed(type).loader({}, { fetch, exec: unexpectedExec, secrets: {}, signal: new AbortController().signal })
    expect(result.metadata?.icon).toBe("https://example.com/owner")
    expect(result.items[0]?.info?.author).toMatchObject({ icon: "https://example.com/alice" })
    expect((result.items[0]?.info?.price as { value: unknown })?.value).toBe(type === "json" ? 0 : "0")
    expect(result.items[0]?.info?.price).toEqual({ value: type === "json" ? 0 : "0", text: "0 USD" })
    expect(result).not.toHaveProperty("annotations")
  })
  it("rejects the removed annotation callback instead of retaining two authoring models", () => {
    expect(() => resolveSource("example", { baseUrl: "https://example.com/", title: "Example", color: "blue", feeds: [{ id: "feed", network: [], loader: { type: "custom", load: async () => ({ items: [] }), annotation: () => "Duplicate" } }] })).toThrow()
  })
})

it.each(["json", "html"] as const)("preserves entity arrays and relative links through the %s loader", async (type) => {
  const json = type === "json"
  const config = { baseUrl: "https://music.example/", title: "Music", color: "blue", feeds: [{
    id: "playlist",
    network: [],

    loader: {
      type,
      url: "/playlist",
      items: json ? "songs" : "article",
      metadata: { title: [{ name: json ? "name" : "h1", icon: json ? "cover" : { select: "header img", attr: "src" } }], icon: json ? "cover" : { select: "header img", attr: "src" } },
      fields: { title: json ? "name" : "h2", url: json ? "url" : { select: ".song", attr: "href" }, info: {
        artists: { items: json ? "artists" : ".artist", fields: {
          id: json ? "id" : { select: "", attr: "data-id" },
          name: json ? "name" : "",
          url: json ? "url" : { select: "", attr: "href" },
        } },
        album: { name: json ? "album.name" : ".album", icon: json ? "album.cover" : { select: ".album img", attr: "src" } },
        count: json ? "count" : ".count",
      } },
    },
  }] }
  const body = json ? JSON.stringify({ name: "Playlist", cover: "/cover", songs: [{ name: "Song", url: "/song", artists: [{ id: "artist:1", name: "Alice", url: "/alice" }, { id: "artist:2", name: "Bob", url: "/bob" }, { id: "artist:3" }], album: { name: "Album", cover: "/cover" }, count: 0 }] }) : "<header><h1>Playlist</h1><img src=\"/cover\"></header><article><h2>Song</h2><a class=\"song\" href=\"/song\"></a><a class=\"artist\" data-id=\"artist:1\" href=\"/alice\">Alice</a><a class=\"artist\" data-id=\"artist:2\" href=\"/bob\">Bob</a><a class=\"artist\" data-id=\"artist:3\"></a><span class=\"album\">Album<img src=\"/cover\"></span><span class=\"count\">0</span></article>"
  const fetch = createFetch().extend({ fetch: async () => new Response(body) })
  const result = await resolveSource("music", config).feeds.playlist!.loader({}, { fetch, exec: unexpectedExec, secrets: {}, signal: new AbortController().signal })
  expect(result.metadata).toMatchObject({ title: [{ name: "Playlist", icon: "https://music.example/cover" }], icon: "https://music.example/cover" })
  expect(result.items[0]?.info?.artists).toEqual([{ id: "artist:1", name: "Alice", url: "https://music.example/alice" }, { id: "artist:2", name: "Bob", url: "https://music.example/bob" }])
  expect(result.items[0]?.info?.count).toBe(json ? 0 : "0")
  expect(result.items[0]?.content).toBeUndefined()
})

it.each(["json", "html"] as const)("preserves ordered title entities through the %s pipeline", async (type) => {
  const json = type === "json"
  const source = resolveSource("example", { baseUrl: "https://example.com/", title: "Example", color: "blue", feeds: [{
    id: "feed",
    network: [],

    loader: {
      type,
      url: "/feed",
      items: json ? "items" : "article",
      metadata: { title: [
        { name: json ? "items.0.author.name" : ".author", url: json ? "items.0.author.url" : { select: ".author", attr: "href" } },
        { template: "Latest" },
      ] },
      fields: {
        title: [
          { id: json ? "author.id" : { select: ".author", attr: "data-id" }, name: json ? "author.name" : ".author", url: json ? "author.url" : { select: ".author", attr: "href" }, icon: json ? "author.icon" : { select: "img", attr: "src" } },
          json ? { select: "title", template: "{{ field.value }}!" } : { select: "h2", template: "{{ field.value }}!" },
        ],
        url: json ? "url" : { select: ".post", attr: "href" },
      },
    },
  }] }).feeds.feed!
  const body = json
    ? JSON.stringify({ items: [{ title: "Post", url: "/post", author: { id: "user:alice", name: "Alice", url: "/alice", icon: "/avatar" } }] })
    : "<article><a class='author' data-id='user:alice' href='/alice'>Alice</a><img src='/avatar'><h2>Post</h2><a class='post' href='/post'></a></article>"
  const result = await source.loader({}, { fetch: createFetch().extend({ fetch: async () => new Response(body) }), exec: unexpectedExec, secrets: {}, signal: new AbortController().signal })
  expect(result.items[0]?.title).toEqual([{ id: "user:alice", name: "Alice", url: "https://example.com/alice", icon: "https://example.com/avatar" }, "Post!"])
  expect(result.metadata?.title).toEqual([{ name: "Alice", url: "https://example.com/alice" }, "Latest"])
  expect(feedText(result.items[0]?.title)).toBe("Alice · Post!")
})
