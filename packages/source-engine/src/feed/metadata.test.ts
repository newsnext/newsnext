import { createFetch } from "@newsnext/sdk/fetch"
import { feedText } from "@newsnext/sdk/models"
import { describe, expect, it } from "vitest"
import { resolveSource } from "../../test/runtime"
import { parseFeedParams } from "../params/index"
import { compileFeedMetadata, resolveFeedMetadata } from "./metadata"

const definition = {
  baseUrl: "https://example.com/",
  vars: { labels: { latest: "Latest", popular: "Popular" } },
  params: {
    owner: { type: "text", title: "Owner", default: "default" },
    sort: { type: "select", title: "Sort", default: "latest", values: [{ label: "Latest", value: "latest" }, { label: "Popular", value: "popular" }] },
  },
  metadata: {
    title: [{ id: "example:user:{{ scope.params.owner }}", name: "{{ scope.params.owner }}", url: "/users/{{ scope.params.owner | url_path }}" }, "{{ source.vars.labels[scope.params.sort] }}"],
    id: "example:user:{{ scope.params.owner }}",
    url: "/users/{{ scope.params.owner | url_path }}",
  },
} as const

describe("shared Feed metadata", () => {
  it("uses normalized actual parameters and resolves URLs after interpolation", () => {
    const template = compileFeedMetadata(definition)
    expect(template.render({ owner: " Alice / Bob ", sort: "popular" })).toEqual({
      id: "example:user:Alice / Bob",
      title: [{ id: "example:user:Alice / Bob", name: "Alice / Bob", url: "https://example.com/users/Alice%20%2F%20Bob" }, "Popular"],
      url: "https://example.com/users/Alice%20%2F%20Bob",
    })
    expect(feedText(template.render().title)).toBe("default · Latest")
    expect(definition.metadata.title[0].name).toBe("{{ scope.params.owner }}")
  })

  it("keeps incomplete draft parameters renderable while execution still rejects them", () => {
    expect(resolveFeedMetadata(definition, { sort: "unknown" }).title?.[1]).toBe("Latest")
    expect(() => parseFeedParams(definition.params, { sort: "unknown" })).toThrow()
  })

  it("does not interpret interpolation syntax supplied by a parameter", () => {
    expect(feedText(resolveFeedMetadata(definition, { owner: "Literal {{ scope.params.sort }}" }).title))
      .toBe("Literal {{ scope.params.sort }} · Latest")
  })

  it("omits empty entities and preserves zero, false and intentionally empty formatted text", () => {
    const value = resolveFeedMetadata({ metadata: { info: {
      missing: { name: "{{ scope.params.missing }}", icon: "/icon" },
      count: 0,
      enabled: false,
      price: { value: 0, text: "" },
      artists: [{ name: "{{ scope.params.missing }}" }, { name: "Alice" }],
    } } })
    expect(value.info).toEqual({ count: 0, enabled: false, price: { value: 0, text: "" }, artists: [{ name: "Alice" }] })
  })

  it.each(["scope.page.title", "scope.query.name", "scope.path.name", "scope.item.title", "scope.request.url", "scope.response.json.name"])("rejects extraction scope %s in shared metadata", (path) => {
    expect(() => resolveSource("example", {
      title: "Example",
      color: "blue",
      feeds: { feed: {
        metadata: { title: [{ name: `{{ ${path} }}` }] },
        loader: { type: "custom", load: async () => ({ items: [] }) },
      } },
    })).toThrow(/example:feed.metadata.title/)
  })
})

it("normalizes author title shorthand before exposing descriptors or collected metadata", async () => {
  const feed = resolveSource("example", { title: "Example", color: "blue", feeds: { feed: {
    metadata: { title: "{{ scope.params.owner }}" },
    params: { owner: { type: "text", title: "Owner", default: "Alice" } },
    loader: { type: "custom", load: async () => ({
      items: [{ title: "Post", url: "https://example.com/post" }],
      metadata: { title: "Loaded title" },
    }) },
  } } }).feeds.feed!
  expect(feed.metadata.title).toEqual(["{{ scope.params.owner }}"])
  expect(resolveFeedMetadata(feed).title).toEqual(["Alice"])
  const result = await feed.loader({}, { fetch: createFetch(), secrets: {}, signal: new AbortController().signal })
  expect(result.metadata?.title).toEqual(["Loaded title"])
  expect(result.items[0]?.title).toEqual(["Post"])
})
