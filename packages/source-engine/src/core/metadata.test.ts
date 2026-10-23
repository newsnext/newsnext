import { describe, expect, it } from "vitest"
import { resolveSource } from "../source/source"
import { compileFeedMetadata, resolveFeedMetadata } from "./metadata"
import { parseFeedParams } from "./params"

const definition = {
  baseUrl: "https://example.com/",
  vars: { labels: { latest: "Latest", popular: "Popular" } },
  params: {
    owner: { type: "text", title: "Owner", default: "default" },
    sort: { type: "select", title: "Sort", default: "latest", values: [{ label: "Latest", value: "latest" }, { label: "Popular", value: "popular" }] },
  },
  metadata: {
    id: "example:user:{{ scope.params.owner }}",
    name: "{{ scope.params.owner }}",
    label: "{{ source.vars.labels[scope.params.sort] }}",
    url: "/users/{{ scope.params.owner | url_path }}",
  },
} as const

describe("shared Feed metadata", () => {
  it("uses normalized actual parameters and resolves URLs after interpolation", () => {
    const template = compileFeedMetadata(definition)
    expect(template.render({ owner: " Alice / Bob ", sort: "popular" })).toEqual({
      id: "example:user:Alice / Bob",
      name: "Alice / Bob",
      label: "Popular",
      url: "https://example.com/users/Alice%20%2F%20Bob",
    })
    expect(template.render().name).toBe("default")
    expect(definition.metadata.name).toBe("{{ scope.params.owner }}")
  })

  it("keeps incomplete draft parameters renderable while execution still rejects them", () => {
    expect(resolveFeedMetadata(definition, { sort: "unknown" }).label).toBe("Latest")
    expect(() => parseFeedParams(definition.params, { sort: "unknown" })).toThrow()
  })

  it("does not interpret interpolation syntax supplied by a parameter", () => {
    expect(resolveFeedMetadata(definition, { owner: "Literal {{ scope.params.sort }}" }).name)
      .toBe("Literal {{ scope.params.sort }}")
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
        metadata: { name: `{{ ${path} }}` },
        loader: { type: "custom", load: async () => ({ items: [] }) },
      } },
    })).toThrow(/example:feed.metadata.name/)
  })
})
