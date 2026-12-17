import { createRadarMatcher, getRadarSuggestions } from "@newsnext/application/radar/matcher"
import { getRadarPageQueryKey } from "@newsnext/application/radar/page-query"
import { describe, expect, it, vi } from "bun:test"

describe("getRadarSuggestions", () => {
  it.each(["", "?q", "?q=", "?q=%20", "?q=Agent&q=", "?other=value"])("rejects missing or blank required query values: %s", (query) => {
    expect(getRadarSuggestions({ url: `https://example.com/search${query}` }, [{
      id: "test:search",
      params: { keyword: { type: "text", title: "Keyword", default: "Unrelated default", required: true } },
      radar: [{ id: "search", match: { hosts: ["example.com"], paths: ["/search"], query: ["q"] }, patch: { params: { keyword: "{{ radar.query.q }}" } } }],
    }])).toEqual([])
  })

  it("uses the final value when a required query key is repeated", () => {
    expect(getRadarSuggestions({ url: "https://example.com/search?q=&q=Agent" }, [{
      id: "test:search",
      radar: [{ id: "search", match: { hosts: ["example.com"], paths: ["/search"], query: ["q"] } }],
    }])).toHaveLength(1)
  })

  it("renders Radar parameters from URL interpolation values", () => {
    expect(getRadarSuggestions(
      { url: "https://example.com/#/topics/path-value?value=hash-value" },
      [
        {
          id: "test:template-params",
          params: {
            value: {
              type: "text",
              title: "Value",
              default: "",
            },
          },
          radar: [
            {
              id: "template-params",
              match: {
                hosts: ["example.com"],
                location: "hash",
                paths: ["/topics/:topic"],
              },
              patch: {
                params: {
                  value: "{{ radar.query.value ?? radar.path.topic }}",
                },
              },
            },
          ],
        },
      ],
    )).toMatchObject([
      {
        patch: { params: { value: "hash-value" } },
      },
    ])
  })

  it("treats a bare hash parameter string as query state", () => {
    const feeds: Parameters<typeof getRadarSuggestions>[1] = [{
      id: "test:hash-query",
      params: {
        value: { type: "text", title: "Value", default: "" },
      },
      radar: [{
        id: "hash-query",
        match: {
          hosts: ["example.com"],
          location: "hash",
          query: ["a"],
        },
        patch: { params: { value: "{{ radar.query.a }}" } },
      }],
    }]

    expect(getRadarSuggestions(
      { url: "https://example.com/#a=b" },
      feeds,
    )).toMatchObject([{ patch: { params: { value: "b" } } }])
    expect(getRadarSuggestions(
      { url: "https://example.com/#other=b" },
      feeds,
    )).toEqual([])
    expect(getRadarSuggestions(
      { url: "https://example.com/#comments" },
      feeds,
    )).toEqual([])
  })

  it("renders Radar parameters from portable page reads", () => {
    const query = { type: "query", key: "identity" } as const
    const matcher = createRadarMatcher([
      {
        id: "test:script-params",
        params: {
          identity: {
            type: "text",
            title: "Identity",
            default: "",
          },
        },
        radar: [
          {
            id: "script-params",
            match: { hosts: ["example.com"] },
            patch: { params: { identity: query } },
          },
        ],
      },
    ])
    const context = { url: "https://example.com/" }

    expect(matcher.getPageParams(context)).toEqual([
      { key: "test:script-params:script-params:identity", query },
    ])
    expect(matcher.getSuggestions({
      ...context,
      pageParamValues: {
        "test:script-params:script-params:identity": "current-account",
      },
    })).toMatchObject([
      { patch: { params: { identity: "current-account" } } },
    ])
  })

  it("derives selected parameter labels after Radar parameter extraction", () => {
    expect(getRadarSuggestions(
      { url: "https://example.com/topics/news" },
      [
        {
          id: "test:radar-context",
          params: {
            value: {
              type: "select",
              title: "Value",
              default: "topic-default",
              values: [{ value: "topic-default", label: "Default label" }, { value: "topic-news", label: "News label" }],
            },
          },
          radar: [
            {
              id: "radar-context",
              match: {
                hosts: ["example.com"],
                paths: ["/topics/:topic"],
              },
              patch: {
                params: {
                  value: "topic-{{ radar.path.topic }}",
                },
                metadata: {
                  title: [{ name: "{{ feed.paramLabels.value }}: {{ feed.params.value }}" }],
                },
              },
            },
          ],
        },
      ],
    )).toMatchObject([
      {
        patch: {
          params: { value: "topic-news" },
          metadata: {
            title: [{ name: "News label: topic-news" }],
          },
        },
      },
    ])
  })

  it("extracts matching page CSS queries for Radar metadata", () => {
    const matcher = createRadarMatcher([
      {
        id: "test:page-query",
        radar: [
          {
            id: "page-query",
            match: {
              hosts: ["example.com"],
              paths: ["/users/:user"],
            },
            patch: {
              metadata: {
                title: [{ name: "Feed", icon: {
                  select: ".profile img",
                  attr: "src",
                  transform: "absolute_url",
                } }],
                icon: {
                  select: ".profile img",
                  attr: "src",
                  transform: "absolute_url",
                },
                description: {
                  select: [".profile .bio", ".bio"],
                  template: "{{ field.value }} · {{ request.url }}",
                },
              },
            },
          },
        ],
      },
    ])
    const context = { url: "https://example.com/users/newsnext" }
    const avatarQuery = { select: ".profile img", attr: "src" }
    const descQuery = { select: [".profile .bio", ".bio"] }

    expect(matcher.getPageQueries(context)).toEqual([avatarQuery, descQuery])
    expect(matcher.getSuggestions({
      ...context,
      pageSelections: {
        [getRadarPageQueryKey(avatarQuery)]: "/avatar.png",
        [getRadarPageQueryKey(descQuery)]: "A personalized news reader",
      },
    })).toMatchObject([
      {
        patch: {
          metadata: {
            title: [{ name: "Feed", icon: "https://example.com/avatar.png" }],
            icon: "https://example.com/avatar.png",
            description: "A personalized news reader · https://example.com/users/newsnext",
          },
        },
      },
    ])
  })

  it("resolves all source metadata overrides", () => {
    expect(getRadarSuggestions(
      { url: "https://example.com/users/newsnext" },
      [
        {
          id: "test:user",

          params: {
            user: {
              type: "text",
              title: "User",
              default: "",
            },
          },
          radar: [
            {
              id: "user",
              match: {
                hosts: ["example.com"],
                paths: ["/users/:user"],
              },
              patch: {
                metadata: {
                  title: [{ name: "Feed", icon: "https://example.com/users/{{ feed.params.user }}.png", url: "https://example.com/users/{{ feed.params.user }}" }, "User {{ feed.params.user }}"],
                  icon: "https://example.com/users/{{ feed.params.user }}.png",
                  description: "Dynamic profile",
                  url: "https://example.com/users/{{ feed.params.user }}",
                },
              },
            },
          ],
        },
      ],
    )).toMatchObject([
      {
        patch: {
          metadata: {
            title: [{ name: "Feed", icon: "https://example.com/users/newsnext.png", url: "https://example.com/users/newsnext" }, "User newsnext"],
            icon: "https://example.com/users/newsnext.png",
            description: "Dynamic profile",
            url: "https://example.com/users/newsnext",
          },
        },
      },
    ])
  })

  it("binds declared path captures and leaves absent or query parameters out of the patch", () => {
    const suggestions = getRadarSuggestions(
      { url: "https://example.com/topics/%20url-value%20/extra?filter=query-value" },
      [
        {
          id: "test:topic-params",
          params: {
            value: { type: "text", title: "Value", default: "default-value" },
            filter: { type: "text", title: "Filter", default: "default-filter" },
            section: { type: "text", title: "Section", default: "default-section" },
          },
          radar: [
            {
              id: "topic-params",
              match: {
                hosts: ["example.com"],
                paths: ["/topics/:value/:other{/:section}"],
              },
            },
          ],
        },
      ],
    )
    expect(suggestions).toHaveLength(1)
    expect(suggestions[0]?.patch.params).toEqual({ value: "url-value" })
  })

  it("lets an explicit parameter mapping override or omit a same-name path capture", () => {
    const matcher = createRadarMatcher([{
      id: "test:topic-params",
      params: { value: { type: "text", title: "Value", default: "default-value" } },
      radar: [{
        id: "topic-params",
        match: { hosts: ["example.com"], paths: ["/topics/:value"] },
        patch: { params: { value: "{{ radar.query.q }}" } },
      }],
    }])
    expect(matcher.getSuggestions({ url: "https://example.com/topics/path-value?q=query-value" })[0]?.patch.params)
      .toEqual({ value: "query-value" })
    expect(matcher.getSuggestions({ url: "https://example.com/topics/path-value" })[0]?.patch.params)
      .toEqual({})
  })

  it("does not treat hash routes as pathname matches", () => {
    expect(getRadarSuggestions(
      { url: "https://example.com/#/playlist?id=1" },
      [
        {
          id: "test:hash-path",
          radar: [
            {
              id: "hash-path",
              match: {
                hosts: ["example.com"],
                paths: ["/playlist"],
              },
            },
          ],
        },
      ],
    )).toEqual([])
  })

  it("creates a default origin radar rule for sources without params or radar", () => {
    expect(getRadarSuggestions(
      { url: "https://example.com/articles/one" },
      [{
        id: "test:default",
        metadata: {
          url: "https://www.example.com/feed",
        },
      }],
    )).toMatchObject([
      {
        ruleId: "default-home-origin",
        feedId: "test:default",
        patch: { params: {} },
      },
    ])
  })

  it("does not create a default radar rule for parameterized sources or explicit radar configs", () => {
    expect(getRadarSuggestions(
      { url: "https://example.com/articles/one" },
      [
        {
          id: "test:parameterized",
          metadata: {
            url: "https://example.com",
          },
          params: {
            topic: {
              type: "text",
              title: "Topic",
              default: "news",
            },
          },
        },
        {
          id: "test:disabled",
          metadata: {
            url: "https://example.com",
          },
          radar: [],
        },
        {
          id: "test:explicit",
          metadata: {
            url: "https://example.com",
          },
          radar: [
            {
              id: "other-path",
              match: { hosts: ["example.com"], paths: ["/other"] },
            },
          ],
        },
      ],
    )).toEqual([])
  })

  it("ignores invalid and non-web home URLs when creating default radar rules", () => {
    expect(getRadarSuggestions(
      { url: "https://example.com/articles/one" },
      [
        { id: "test:invalid-home", metadata: {
          url: "not a url",
        } },
        { id: "test:extension-home", metadata: {
          url: "chrome-extension://example/page.html",
        } },
      ],
    )).toEqual([])
  })

  it("uses priority to break equal-specificity ties", () => {
    expect(getRadarSuggestions(
      { url: "https://example.com/a" },
      [
        {
          id: "test:low",
          radar: [
            {
              id: "low",
              match: { hosts: ["example.com"], paths: ["/a"] },
              priority: 1,
            },
          ],
        },
        {
          id: "test:high",
          radar: [
            {
              id: "high",
              match: { hosts: ["example.com"], paths: ["/a"] },
              priority: 2,
            },
          ],
        },
      ],
    ).map(suggestion => suggestion.feedId)).toEqual(["test:high", "test:low"])
  })

  it("orders simultaneous matches by query, path, and host granularity", () => {
    const suggestions = getRadarSuggestions(
      { url: "https://example.com/topics/news?view=latest" },
      [
        {
          id: "test:host-only",
          radar: [{ id: "host-only", match: { hosts: ["example.com"] } }],
        },
        {
          id: "test:wildcard",
          radar: [{ id: "wildcard", match: { hosts: ["example.com"], paths: ["/topics/*rest"] } }],
        },
        {
          id: "test:generic-params",
          radar: [{ id: "generic-params", match: { hosts: ["example.com"], paths: ["/:section/:topic"] } }],
        },
        {
          id: "test:specific-param",
          radar: [{ id: "specific-param", match: { hosts: ["example.com"], paths: ["/topics/:topic"] } }],
        },
        {
          id: "test:exact",
          radar: [{ id: "exact", match: { hosts: ["example.com"], paths: ["/topics/news"] } }],
        },
        {
          id: "test:query",
          radar: [{
            id: "query",
            match: {
              hosts: ["example.com"],
              paths: ["/topics/news"],
              query: ["view"],
            },
            priority: 100,
          }],
        },
      ],
    )

    expect(suggestions.map(suggestion => suggestion.feedId)).toEqual([
      "test:query",
      "test:exact",
      "test:specific-param",
      "test:generic-params",
      "test:wildcard",
      "test:host-only",
    ])
  })

  it("matches structured path, query, and hash constraints", () => {
    expect(getRadarSuggestions(
      { url: "https://example.com/#/library/42?kind=album&item=7&tab=latest" },
      [{
        id: "test:structured",
        params: {
          album: {
            type: "text",
            title: "Album",
            default: "",
            validate: { format: "digits" },
          },
          item: {
            type: "text",
            title: "Item",
            default: "",
            validate: { format: "digits" },
          },
        },
        radar: [{
          id: "structured",
          match: {
            hosts: ["example.com"],
            location: "hash",
            paths: ["/library/:album"],
            query: ["item", "kind"],
          },
          patch: {
            params: {
              album: "{{ radar.path.album }}",
              item: "{{ radar.query.item }}",
            },
          },
        }],
      }],
    )).toMatchObject([{ patch: { params: { album: "42", item: "7" } } }])

    expect(getRadarSuggestions(
      { url: "https://example.com/#/library/not-an-id?kind=album" },
      [{
        id: "test:structured",
        params: {
          album: {
            type: "text",
            title: "Album",
            default: "",
            validate: { format: "digits" },
          },
        },
        radar: [{
          id: "structured",
          match: {
            hosts: ["example.com"],
            location: "hash",
            paths: ["/library/:album"],
          },
          patch: { params: { album: "{{ radar.path.album }}" } },
        }],
      }],
    )).toEqual([])
  })

  it("uses the most specific matching include pattern", () => {
    expect(getRadarSuggestions(
      { url: "https://example.com/topics/news" },
      [{
        id: "test:overlap",
        params: {
          value: {
            type: "text",
            title: "Value",
            default: "",
          },
        },
        radar: [{
          id: "overlap",
          match: {
            hosts: ["example.com"],
            paths: ["/topics/:topic", "/topics/news"],
          },
          patch: {
            params: {
              value: "{{ radar.path.topic ?? 'exact' }}",
            },
          },
        }],
      }],
    )).toMatchObject([{ patch: { params: { value: "exact" } } }])
  })

  it("uses priority only after match specificity", () => {
    expect(getRadarSuggestions(
      { url: "https://example.com/topics/news" },
      [
        {
          id: "test:host-high-priority",
          radar: [{
            id: "host-high-priority",
            match: { hosts: ["example.com"] },
            priority: 100,
          }],
        },
        {
          id: "test:path-low-priority",
          radar: [{
            id: "path-low-priority",
            match: { hosts: ["example.com"], paths: ["/topics/news"] },
            priority: -100,
          }],
        },
      ],
    ).map(suggestion => suggestion.feedId)).toEqual([
      "test:path-low-priority",
      "test:host-high-priority",
    ])
  })

  it("prioritizes explicit path rules over generated origin rules", () => {
    expect(getRadarSuggestions(
      { url: "https://example.com/ranking" },
      [
        {
          id: "test:generic-one",
          metadata: {
            url: "https://example.com",
          },
        },
        {
          id: "test:generic-two",
          metadata: {
            url: "https://example.com/feed",
          },
        },
        {
          id: "test:ranking",
          radar: [
            {
              id: "ranking",
              match: { hosts: ["example.com"], paths: ["/ranking"] },
            },
          ],
        },
      ],
    ).map(suggestion => suggestion.feedId)).toEqual([
      "test:ranking",
      "test:generic-one",
      "test:generic-two",
    ])
  })

  it("excludes matching paths before resolving suggestions", () => {
    expect(getRadarSuggestions(
      { url: "https://x.com/Search" },
      [
        {
          id: "x:user",
          params: {
            username: {
              type: "text",
              title: "Username",
              default: "elonmusk",
            },
          },
          radar: [
            {
              id: "x-user",
              match: {
                hosts: ["x.com"],
                paths: {
                  include: ["/:username"],
                  exclude: ["/search"],
                },
              },
              patch: {
                params: {
                  username: "{{ radar.path.username }}",
                },
              },
            },
          ],
        },
      ],
    )).toEqual([])
  })

  it("keeps suggestions distinct when params patches differ", () => {
    expect(getRadarSuggestions(
      { url: "https://example.com/a" },
      [
        {
          id: "test:object",
          params: {
            value: {
              type: "text",
              title: "Value",
              default: "",
            },
          },
          radar: [
            {
              id: "object",
              match: { hosts: ["example.com"], paths: ["/a"] },
              patch: {
                params: { value: "one" },
              },
            },
            {
              id: "object",
              match: { hosts: ["example.com"], paths: ["/a"] },
              patch: {
                params: { value: "two" },
              },
            },
          ],
        },
      ],
    )).toHaveLength(2)
  })

  it("ignores invalid matcher patterns without throwing", () => {
    expect(getRadarSuggestions(
      { url: "https://example.com/a" },
      [
        {
          id: "test:invalid-path",
          radar: [
            {
              id: "invalid-path",
              match: { hosts: ["example.com"], paths: ["/*"] },
            },
          ],
        },
      ],
    )).toEqual([])
  })
})

it("preserves semantic title parts through Radar page extraction", () => {
  const feeds: Parameters<typeof getRadarSuggestions>[1] = [{
    id: "test:composed",
    radar: [{ id: "profile", match: { hosts: ["example.com"], paths: ["/user"] }, patch: { metadata: {
      title: [{ name: { select: "h1" }, id: "profile" }, "Latest"],
    } } }],
  }]
  const matcher = createRadarMatcher(feeds)
  const context = { url: "https://example.com/user" }
  const queries = matcher.getPageQueries(context)
  expect(queries).toHaveLength(1)
  expect(matcher.getSuggestions(context)[0]?.patch).not.toHaveProperty("metadata")
  const pageSelections = { [getRadarPageQueryKey(queries[0]!)]: "Alice" }
  expect(matcher.getSuggestions({ ...context, pageSelections })[0]?.patch.metadata)
    .toMatchObject({ title: [{ name: "Alice" }, "Latest"] })
})

it("rejects Radar title parts without a generated value", () => {
  const feeds = [{
    id: "test:references",
    radar: [{ id: "profile", match: { hosts: ["example.com"], paths: ["/user"] }, patch: { metadata: {
      title: [{ name: { template: { field: "author.name" } } }, { template: "Latest" }],
    } } }],
  }]
  const error = vi.spyOn(console, "error").mockImplementation(() => {})
  try {
    const matcher = createRadarMatcher(feeds as unknown as Parameters<typeof getRadarSuggestions>[1])
    expect(matcher.getSuggestions({ url: "https://example.com/user" })).toEqual([])
    expect(error).toHaveBeenCalled()
  } finally {
    error.mockRestore()
  }
})

it("extracts ordered automatic title entities from Radar", () => {
  const [suggestion] = getRadarSuggestions({ url: "https://example.com/alice" }, [{
    id: "example:user",

    radar: [{ id: "user", match: { hosts: ["example.com"], paths: ["/:user"] }, patch: { metadata: {
      title: [
        { id: "user:{{ radar.path.user }}", name: "{{ radar.path.user }}", url: "https://example.com/{{ radar.path.user }}" },
        { template: "Latest" },
      ],
    } } }],
  }])
  expect(suggestion?.patch?.metadata?.title).toEqual([{ id: "user:alice", name: "alice", url: "https://example.com/alice" }, "Latest"])
})
