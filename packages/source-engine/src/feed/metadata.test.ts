import { createFetch } from "@newsnext/sdk/fetch"
import { feedText } from "@newsnext/sdk/models"
import { describe, expect, it } from "bun:test"
import { resolveSource, unexpectedExec } from "../../test/runtime"
import { parseFeedParams } from "../params/index"
import { compileFeedMetadata, resolveFeedMetadata } from "./metadata"

const definition = {

  params: {
    owner: { type: "text", title: "Owner", default: "default" },
    sort: { type: "select", title: "Sort", default: "latest", values: [{ label: "Latest", value: "latest" }, { label: "Popular", value: "popular" }] },
  },
  metadata: {
    title: [{ id: "example:user:{{ feed.params.owner }}", name: "{{ feed.params.owner }}", url: "/users/{{ feed.params.owner | url_path }}" }, "{{ feed.paramLabels.sort }}"],
    id: "example:user:{{ feed.params.owner }}",
    url: "/users/{{ feed.params.owner | url_path }}",
  },
} as const

describe("shared Feed metadata", () => {
  it("uses normalized actual parameters without rewriting interpolated URLs", () => {
    const template = compileFeedMetadata(definition)
    expect(template.render({ owner: " Alice / Bob ", sort: "popular" })).toEqual({
      id: "example:user:Alice / Bob",
      title: [{ id: "example:user:Alice / Bob", name: "Alice / Bob", url: "/users/Alice%20%2F%20Bob" }, "Popular"],
      url: "/users/Alice%20%2F%20Bob",
    })
    expect(feedText(template.render().title)).toBe("default · Latest")
    expect(definition.metadata.title[0].name).toBe("{{ feed.params.owner }}")
  })

  it("keeps incomplete draft parameters renderable while execution still rejects them", () => {
    expect(resolveFeedMetadata(definition, { sort: "unknown" }).title?.[1]).toBe("Latest")
    expect(() => parseFeedParams(definition.params, { sort: "unknown" })).toThrow()
  })

  it("does not interpret interpolation syntax supplied by a parameter", () => {
    expect(feedText(resolveFeedMetadata(definition, { owner: "Literal {{ feed.params.sort }}" }).title))
      .toBe("Literal {{ feed.params.sort }} · Latest")
  })

  it("omits empty entities and preserves zero, false and intentionally empty formatted text", () => {
    const value = resolveFeedMetadata({ params: { missing: { type: "text", title: "Missing", default: "" } }, metadata: { info: {
      missing: { name: "{{ feed.params.missing }}", icon: "/icon" },
      count: 0,
      enabled: false,
      price: { value: 0, text: "" },
      artists: [{ name: "{{ feed.params.missing }}" }, { name: "Alice" }],
    } } })
    expect(value.info).toEqual({ count: 0, enabled: false, price: { value: 0, text: "" }, artists: [{ name: "Alice" }] })
  })

  it.each(["page.title", "query.name", "path.name", "item.title", "request.url", "response.json.name"])("rejects extraction scope %s in shared metadata", (path) => {
    expect(() => resolveSource("example", {
      title: "Example",
      color: "blue",
      feeds: [{ id: "feed", network: [], metadata: { title: [{ name: `{{ ${path} }}` }] }, loader: { type: "custom", load: async () => ({ items: [] }) } }],
    })).toThrow(/example:feed.*metadata\.title\.0\.name/)
  })
})

it("normalizes author title shorthand before exposing descriptors or collected metadata", async () => {
  const feed = resolveSource("example", { title: "Example", color: "blue", feeds: [{
    id: "feed",
    name: "User posts",
    network: [],
    metadata: { title: "{{ feed.params.owner }}" },
    params: { owner: { type: "text", title: "Owner", default: "Alice" } },
    loader: { type: "custom", load: async () => ({
      items: [{ title: "Post", url: "https://example.com/post" }],
      metadata: { title: "Loaded title" },
    }) },
  }] }).feeds.feed!
  expect(feed.name).toBe("User posts")
  expect(feed.metadata.title).toEqual(["{{ feed.params.owner }}"])
  expect(resolveFeedMetadata(feed).title).toEqual(["Alice"])
  const result = await feed.loader({}, { fetch: createFetch(), exec: unexpectedExec, secrets: {}, signal: new AbortController().signal })
  expect(result.metadata?.title).toEqual(["Loaded title"])
  expect(result.items[0]?.title).toEqual(["Post"])
})

it("uses the catalog name as the default title without repeating metadata", () => {
  const feed = resolveSource("example", { title: "Example", color: "blue", feeds: [{
    id: "feed",
    name: "Latest",
    network: [],
    metadata: { url: "/latest" },
    loader: { type: "custom", load: async () => ({ items: [] }) },
  }], baseUrl: "https://example.com/" }).feeds.feed!
  expect(resolveFeedMetadata(feed)).toMatchObject({ title: ["Latest"], url: "https://example.com/latest" })
})
