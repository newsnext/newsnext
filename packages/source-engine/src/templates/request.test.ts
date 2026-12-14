import { describe, expect, it } from "bun:test"
import { compileFeedFetchOptions, compileFeedRequest, staticFeedRequest } from "./request"

describe("source request templates", () => {
  it("renders the bare URL and the complete request from the same scope", () => {
    const request = compileFeedRequest({
      url: "https://example.com/search/{{ feed.params.category | url_path }}",
      query: { q: "{{ feed.params.q }}", optional: "{{ feed.params.optional }}", enabled: false, count: 0 },
      fetchOptions: { json: { q: "{{ feed.params.q }}" } },
    }, "test.loader")
    const initialScope = { feed: { params: { category: "news" } } }
    expect(request.renderUrl(initialScope)).toBe("https://example.com/search/news")
    expect(request.renderRequestUrl(initialScope)).toBe("https://example.com/search/news?enabled=false&count=0")
    const scope = { feed: { params: { category: "a/b", q: "A&B 中文" } } }
    const url = new URL(request.renderRequestUrl(scope))
    expect(url.pathname).toBe("/search/a%2Fb")
    expect(Object.fromEntries(url.searchParams)).toEqual({ q: "A&B 中文", enabled: "false", count: "0" })
    const first = request.renderFetchOptions(scope)
    expect(first).toEqual({ json: { q: "A&B 中文" } })
    if (first) first.json = null
    expect(request.renderFetchOptions(scope)).toEqual({ json: { q: "A&B 中文" } })
    const secondScope = { feed: { params: { category: "other", q: "next" } } }
    expect(request.renderFetchOptions(secondScope)).toEqual({ json: { q: "next" } })
  })

  it("checks static routes without guessing a path affected by a dynamic query", () => {
    const literal = { url: "https://example.com/feed ", query: { page: 1 } }
    const dynamic = { url: "https://example.com/feed ", query: { q: "{{ feed.params.q }}" } }
    const ordinary = { ...dynamic, url: "https://example.com/feed" }
    expect(staticFeedRequest(literal, compileFeedRequest(literal, "test.loader"))?.url).toBe("https://example.com/feed%20?page=1")
    expect(staticFeedRequest(dynamic, compileFeedRequest(dynamic, "test.loader"))).toBeUndefined()
    expect(staticFeedRequest(ordinary, compileFeedRequest(ordinary, "test.loader"))?.url).toBe("https://example.com/feed")
  })

  it("preserves JSON types while keeping headers and mixed text as strings", () => {
    const options = compileFeedFetchOptions({
      method: "POST",
      headers: { "x-count": "{{ feed.params.count }}", "x-enabled": "{{ feed.params.enabled }}" },
      json: {
        count: "{{ feed.params.count }}",
        enabled: "{{ feed.params.enabled ?? true }}",
        absent: "{{ feed.params.absent ?? null }}",
        empty: "{{ feed.params.empty }}",
        id: "{{ feed.params.id }}",
        label: "Count: {{ feed.params.count }}",
        padded: " {{ feed.params.count }} ",
        encoded: "{{ feed.params.count | url_query }}",
        payload: "{{ feed.params.payload }}",
        items: ["{{ feed.params.enabled }}", "{{ feed.params.count }}"],
      },
    }, "test.loader.fetchOptions")
    const payload = { tags: ["News"], deleted: null, text: "{{ feed.params.secret }}" }
    const scope = { feed: { params: { payload, count: 0, enabled: false, empty: "", id: "1983553349228987887" } } }
    const result = options.render(scope)
    expect(result).toEqual({
      method: "POST",
      headers: { "x-count": "0", "x-enabled": "false" },
      json: { count: 0, enabled: false, absent: null, empty: "", id: "1983553349228987887", label: "Count: 0", padded: " 0 ", encoded: "0", payload, items: [false, 0] },
    })
  })

  it("validates missing JSON values at the request boundary with their field location", () => {
    const options = compileFeedFetchOptions({ json: { nested: { id: "{{ feed.params.id }}" } } }, "test.loader.fetchOptions")
    expect(() => options.render({ feed: { params: {} } }))
      .toThrow("test.loader.fetchOptions.json.nested.id: JSON request value is missing")
  })

  it("rejects empty request URLs and renders missing request text as empty strings", () => {
    const scope = { feed: { params: {} } }
    for (const url of ["{{ feed.params.url }}", " "]) {
      const request = compileFeedRequest({ url }, "test.loader")
      expect(() => request.renderUrl(scope))
        .toThrow("test.loader.url: Request URL is missing")
    }
    const headers = compileFeedFetchOptions({ headers: { authorization: "Bearer {{ feed.params.token }}" } }, "test.loader.fetchOptions")
    expect(headers.render(scope)).toEqual({ headers: { authorization: "Bearer " } })
    const body = compileFeedFetchOptions({ body: "{{ feed.params.body }}" }, "test.loader.fetchOptions")
    expect(body.render(scope)).toEqual({ body: "" })
    expect(body.render({ feed: { params: { body: "" } } }))
      .toEqual({ body: "" })
  })

  it("rejects values JSON.stringify would silently discard or coerce", () => {
    for (const invalid of [undefined, NaN, Infinity, () => "News", new Date(), 1n]) {
      const options = compileFeedFetchOptions({ json: { field: { value: "{{ feed.params.value }}" } } }, "test.loader.fetchOptions")
      expect(() => options.render({ feed: { params: { value: invalid } } })).toThrow()
    }
    expect(() => compileFeedFetchOptions({ json: { field: { value: undefined } } }, "test.loader.fetchOptions")).toThrow("Invalid source template")
  })

  it("bounds static and interpolated JSON nesting, size, and cycles", () => {
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(() => compileFeedFetchOptions({ json: cyclic }, "test.loader.fetchOptions")).toThrow("limits")
    const options = compileFeedFetchOptions({ json: "{{ feed.params.payload }}" }, "test.loader.fetchOptions")
    for (const payload of [cyclic, Array.from({ length: 10_001 }).fill(0), "x".repeat(100_001), Array.from({ length: 100 }, () => "x".repeat(1001))]) {
      expect(() => options.render({ feed: { params: { payload } } })).toThrow()
    }
  })
})
