import { describe, expect, it } from "bun:test"
import {
  compileFeedTemplate,
  compileFeedTemplateValue,
  isTemplate,
} from "./index"

describe("source templates", () => {
  it("validates parameter declarations even when a template binding is cached", () => {
    const options = { location: "test.template", slot: "metadata" as const }
    const params = { owner: { type: "text" as const, title: "Owner", default: "Alice" } }
    compileFeedTemplate("{{ feed.params.owner }}", { ...options, params })
    expect(() => compileFeedTemplate("{{ feed.params.owner }}", { ...options, params: {} }))
      .toThrow("Feed parameter \"owner\" is not declared")
    expect(() => compileFeedTemplate("{{ feed.paramLabels.owner }}", { ...options, params }))
      .toThrow("Feed parameter \"owner\" has no select label")
    expect(() => compileFeedTemplate("{{ feed.params[feed.params.typo] }}", { ...options, params }))
      .toThrow("Feed parameter \"typo\" is not declared")
  })

  it.each(["params.user", "paramLabels.sort", "value", "path.user", "query.user", "page.title", "index", "response.json", "feed.title"])("rejects unavailable or unqualified path %s", (path) => {
    expect(() => compileFeedTemplate(`{{ ${path} }}`, { location: "test.template", slot: "jsonField" }))
      .toThrow("not available")
  })

  it("restricts item to JSON collection fields", () => {
    expect(() => compileFeedTemplate("{{ item.title }}", { location: "test.template", slot: "field" }))
      .toThrow("not available")
    expect(compileFeedTemplate("{{ item.title }}", { location: "test.template", slot: "jsonField" })
      .render({ item: { title: "Original" } })).toBe("Original")
  })

  it.each(["request", "metadata", "field", "jsonField", "radarParams", "radarMetadata"] as const)("rejects the scope wrapper in %s templates", (slot) => {
    expect(() => compileFeedTemplate("{{ scope.params.user }}", { location: "test.template", slot }))
      .toThrow("Template path \"scope.params.user\" is not available")
  })

  it("renders templates recursively in plain objects and arrays", () => {
    const templates = compileFeedTemplateValue({
      headers: {
        authorization: "Bearer {{ feed.params.token }}",
      },
      tags: ["static", "{{ feed.params.tag }}"],
    }, {
      location: "test.loader.fetchOptions",
      slot: "request",
    })

    expect(templates.render({ feed: { params: { tag: "news", token: "secret" } } })).toEqual({
      headers: {
        authorization: "Bearer secret",
      },
      tags: ["static", "news"],
    })
  })

  it("binds shared source templates to their source locations", () => {
    const first = compileFeedTemplate(
      "https://example.com/{{ feed.params.path }}",
      { location: "first.loader.url", slot: "request" },
    )
    const second = compileFeedTemplate(
      "https://example.com/{{ feed.params.path }}",
      { location: "second.loader.url", slot: "request" },
    )
    const repeated = compileFeedTemplate(
      "https://example.com/{{ feed.params.path }}",
      { location: "first.loader.url", slot: "request" },
    )

    expect(first).not.toBe(second)
    expect(repeated).toBe(first)
    expect(first.location).toBe("first.loader.url")
    expect(second.location).toBe("second.loader.url")
    expect(first.render({ feed: { params: { path: "news" } } })).toBe("https://example.com/news")
  })

  it("validates paths against the source template slot", () => {
    expect(() => compileFeedTemplate(
      "{{ feed.params.value }}",
      { location: "test.radar.patch.params.value", slot: "radarParams" },
    )).toThrow("Template path \"feed.params.value\" is not available")
    for (const slot of ["request", "radarParams"] as const) {
      expect(() => compileFeedTemplate("{{ feed.paramLabels.sort }}", {
        location: "test",
        slot,
      })).toThrow("not available")
    }
  })

  it("renders missing values as empty text and reports actual render failures", () => {
    const template = compileFeedTemplate(
      "{{ field.value }}",
      { location: "test.loader.fields.title.template", slot: "field" },
    )

    expect(template.render({})).toBe("")
    expect(() => template.render({ field: { value: {} } }))
      .toThrow("Failed to render source template at test.loader.fields.title.template")
  })

  it("renders empty text for sparse Radar parameters and honors explicit fallbacks", () => {
    const template = compileFeedTemplate("{{ radar.query.optional }}", { location: "test.radar.patch.params.value", slot: "radarParams" })
    expect(template.render({ radar: { query: {} } })).toBe("")
    const fallback = compileFeedTemplate("{{ radar.query.optional ?? 'News' }}", { location: "test.radar.patch.params.value", slot: "radarParams" })
    expect(fallback.render({ radar: { query: {} } })).toBe("News")
  })

  it("preserves mixed text with missing inputs and honors explicit fallbacks", () => {
    const template = compileFeedTemplate("By {{ item.author.name }} · {{ item.attributes.topic }}", {
      location: "test.loader.fields.info",
      slot: "jsonField",
    })
    expect(template.render({ item: { author: { name: "Author" } } })).toBe("By Author · ")
    expect(template.render({ item: { author: { name: "Author" }, attributes: { topic: "News" } } })).toBe("By Author · News")
    const fallback = compileFeedTemplate("{{ item.author.name ?? 'Anonymous' }}", { location: "test.loader.fields.info", slot: "jsonField" })
    expect(fallback.render({ item: {} })).toBe("Anonymous")
  })

  it("only identifies strings containing template expressions", () => {
    expect(isTemplate("item.title")).toBe(false)
    expect(isTemplate("{{ item.title }}")).toBe(true)
    expect(isTemplate("{% if item %}yes{% endif %}")).toBe(true)
  })

  it("keeps static slot values literal", () => {
    const template = compileFeedTemplate(
      "Literal | raw",
      { location: "test.loader.url", slot: "request" },
    )

    expect(template.render({})).toBe("Literal | raw")
  })

  it("reports invalid templates with their source location", () => {
    expect(() => compileFeedTemplate(
      "{{ feed.params.id | unknown_filter }}",
      { location: "test:feed.loader.url", slot: "request" },
    )).toThrow("Invalid source template at test:feed.loader.url")
  })

  it("validates available template paths", () => {
    expect(() => compileFeedTemplate(
      "{{ item.id }}",
      { location: "test:feed.loader.url", slot: "request" },
    )).toThrow("Template path \"item.id\" is not available")
  })

  it("uses the schema-provided output mode for HTML templates", () => {
    const template = compileFeedTemplate(
      "<strong>{{ field.value }}</strong>",
      {
        location: "test:feed.loader.fields.content.html.template",
        output: "html",
        slot: "field",
      },
    )

    expect(template.render({ field: { value: "<em>unsafe</em>" } }))
      .toBe("<strong>&lt;em&gt;unsafe&lt;/em&gt;</strong>")
  })

  it.each([
    "{% if params.id %}yes{% endif %}",
    "{%- unless params.id -%}yes{%- endunless -%}",
    "{% case params.id %}{% when 1 %}yes{% endcase %}",
    "{% assign value = 1 %}{{ field.value }}",
    "{% capture value %}yes{% endcapture %}",
    "{% for value in params.values %}{{ field.value }}{% endfor %}",
    "{% include 'secret' %}",
    "{% raw %}{{ unsafe }}{% endraw %}",
    "{% liquid\ninclude 'secret'\n%}",
  ])("rejects template tags: %s", (template) => {
    expect(() => compileFeedTemplate(template, {
      location: "test.loader.url",
      slot: "request",
    })).toThrow("Invalid source template at test.loader.url: Template tags are not allowed")
  })
})
