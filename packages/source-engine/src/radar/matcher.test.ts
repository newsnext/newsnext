import type { RadarPageParam, RadarPageQuery } from "./page"
import type { FeedDescriptor, RadarSuggestion } from "@newsnext/sdk/models"
import { getRadarPageQueryKey } from "./page"
import { describe, expect, it } from "bun:test"
import { callNative } from "../../../../scripts/test-feed-host"

type RadarFeed = Pick<FeedDescriptor, "id" | "params" | "radar"> & Partial<Pick<FeedDescriptor, "metadata">>

interface RadarContext {
  url: string
  pageParamValues?: Record<string, string>
  pageSelections?: Record<string, string>
}

function getRadarSuggestions(context: RadarContext, feeds: RadarFeed[]): RadarSuggestion[] {
  return callNative("radar", feeds, context)
}

function getRadarPlan(context: RadarContext, feeds: RadarFeed[]): { pageQueries: RadarPageQuery[], pageParams: RadarPageParam[] } {
  return callNative("radarPlan", feeds, context)
}

describe("getRadarSuggestions", () => {
  it.each(["", "?q", "?q=", "?q=%20", "?q=Agent&q=", "?other=value"])("rejects missing or blank required query values: %s", (query) => {
    expect(getRadarSuggestions({ url: `https://example.com/search${query}` }, [{
      id: "test:search",
      params: { keyword: { type: "text", title: "Keyword", default: "Unrelated default", required: true } },
      radar: [{ id: "search", match: { hosts: ["example.com"], paths: ["/search"], query: ["q"] }, patch: { params: { keyword: "{{ radar.query.q }}" } } }],
    }])).toEqual([])
  })

  it("keeps usable rules when a sibling rule cannot compile", () => {
    const suggestions = getRadarSuggestions({ url: "https://example.com/news" }, [{
      id: "example:news",
      radar: [
        { id: "invalid", match: { hosts: ["example.com"], paths: ["/news{/:page}"] } },
        { id: "valid", match: { hosts: ["example.com"], paths: ["/news"] } },
      ],
    }])
    expect(suggestions.map(item => item.ruleId)).toEqual(["valid"])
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
    const feeds: RadarFeed[] = [{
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
    const feeds: RadarFeed[] = [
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
    ]
    const context = { url: "https://example.com/" }

    expect(getRadarPlan(context, feeds).pageParams).toEqual([
      { key: "test:script-params:script-params:identity", query },
    ])
    expect(getRadarSuggestions({
      ...context,
      pageParamValues: {
        "test:script-params:script-params:identity": "current-account",
      },
    }, feeds)).toMatchObject([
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
    const feeds: RadarFeed[] = [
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
    ]
    const context = { url: "https://example.com/users/newsnext" }
    const avatarQuery = { select: ".profile img", attr: "src" }
    const descQuery = { select: [".profile .bio", ".bio"] }

    const { pageQueries } = getRadarPlan(context, feeds)
    expect(pageQueries).toHaveLength(2)
    expect(pageQueries).toContainEqual(avatarQuery)
    expect(pageQueries).toContainEqual(descQuery)
    expect(getRadarSuggestions({
      ...context,
      pageSelections: {
        [getRadarPageQueryKey(avatarQuery)]: "/avatar.png",
        [getRadarPageQueryKey(descQuery)]: "A personalized news reader",
      },
    }, feeds)).toMatchObject([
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

  it("round-trips nested page queries through the extension's selection key", () => {
    const feeds: RadarFeed[] = [{
      id: "test:profile",
      radar: [{
        id: "profile",
        match: { hosts: ["example.com"] },
        patch: { metadata: { description: {
          select: ["section > h1", ".title"],
          traverse: [{ type: "parent" }, { type: "next", selector: "[data-user='a&b']" }],
          all: true,
          separator: " · ",
        } } },
      }],
    }]
    const context = { url: "https://example.com/" }
    const { pageQueries } = getRadarPlan(context, feeds)
    expect(pageQueries).toHaveLength(1)
    const pageSelections = { [getRadarPageQueryKey(pageQueries[0]!)]: "News · Latest" }
    expect(getRadarSuggestions({ ...context, pageSelections }, feeds)[0]?.patch.metadata?.description).toBe("News · Latest")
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

  it.each([
    ["", { value: "url-value" }],
    ["/science", { value: "url-value", section: "science" }],
  ] as const)("binds only declared path captures with optional section '%s'", (suffix, expected) => {
    const suggestions = getRadarSuggestions(
      { url: `https://example.com/topics/%20url-value%20/extra${suffix}?filter=query-value` },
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
                paths: ["/topics/:value/:other/:section?"],
              },
            },
          ],
        },
      ],
    )
    expect(suggestions).toHaveLength(1)
    expect(suggestions[0]?.patch.params).toEqual(expected)
  })

  it("distinguishes a single wildcard from a nonempty named remainder", () => {
    const feeds: RadarFeed[] = [{
      id: "example:files",
      params: { parts: { type: "text", title: "Path", default: "" } },
      radar: [
        { id: "one", match: { hosts: ["example.com"], paths: ["/files/*"] } },
        { id: "many", match: { hosts: ["example.com"], paths: ["/files/*parts"] } },
      ],
    }]
    const files = (path: string) => getRadarSuggestions({ url: `https://example.com/files${path}` }, feeds)
    expect(files("")).toEqual([])
    expect(files("/doc").map(item => item.ruleId).sort()).toEqual(["many", "one"])
    expect(files("/doc/a%20b")).toMatchObject([{ ruleId: "many", patch: { params: { parts: "doc/a b" } } }])
  })

  it.each([
    ["/list-42", "list", { listId: "42" }],
    ["/timeline/all/list-42/pending", "list", { listId: "42" }],
    ["/timeline/all/123", "feed", { feedId: "123" }],
    ["/timeline/articles/123/entry/456", "feed", { feedId: "123" }],
  ] as const)("extracts the Folo subscription from %s", (path, ruleId, expected) => {
    const suggestions = getRadarSuggestions({ url: `https://app.folo.is${path}` }, [{
      id: "example:timeline",
      params: {
        listId: { type: "text", title: "List", default: "1", validate: { format: "digits" } },
        feedId: { type: "text", title: "Feed", default: "1", validate: { format: "digits" } },
      },
      radar: [
        { id: "list", match: { hosts: ["app.folo.is"], paths: ["/**/list-:listId/**"] } },
        { id: "feed", match: { hosts: ["app.folo.is"], paths: ["/timeline/*/:feedId/**"] } },
      ],
    }])
    expect(suggestions).toHaveLength(1)
    expect(suggestions[0]?.ruleId).toBe(ruleId)
    expect(suggestions[0]?.patch.params).toEqual(expected)
  })

  it("strips only numeric Hupu pagination and excludes thread URLs", () => {
    const feeds: RadarFeed[] = [{
      id: "example:forum",
      params: { section: { type: "text", title: "Section", default: "nba" } },
      radar: [{
        id: "section",
        match: {
          hosts: ["bbs.hupu.com"],
          paths: { include: ["/:section", "/:section-:page(\\d+)"], exclude: ["/:tid.html"] },
        },
      }],
    }]
    const forum = (path: string) => getRadarSuggestions({ url: `https://bbs.hupu.com/${path}` }, feeds)
    expect(forum("nba")[0]?.patch.params).toEqual({ section: "nba" })
    expect(forum("topic-daily-123")[0]?.patch.params).toEqual({ section: "topic-daily" })
    expect(forum("nba-2k")[0]?.patch.params).toEqual({ section: "nba-2k" })
    expect(forum("123.html")).toEqual([])
  })

  it.each([
    ["/:section-:page(\\d+)?", "topic-daily", { section: "topic-daily" }],
    ["/:section-:page(\\d+)?", "topic-daily-12", { section: "topic-daily", page: "12" }],
    ["/:section-:page(\\d+)?", "nba-2k", { section: "nba-2k" }],
    ["/:section-postdate-:page(\\d+)?", "nba-postdate", { section: "nba" }],
    ["/:section-postdate-:page(\\d+)?", "nba-postdate-3", { section: "nba", page: "3" }],
  ] as const)("captures only the supplied Hupu suffix in %s for %s", (pattern, path, expected) => {
    const suggestions = getRadarSuggestions({ url: `https://bbs.hupu.com/${path}` }, [{
      id: "example:forum",
      params: {
        section: { type: "text", title: "Section", default: "nba" },
        page: { type: "text", title: "Page", default: "1" },
      },
      radar: [{ id: "section", match: { hosts: ["bbs.hupu.com"], paths: [pattern] } }],
    }])
    expect(suggestions[0]?.patch.params).toEqual(expected)
  })

  it("binds two constrained captures from one segment and validates the entire segment", () => {
    const feeds: RadarFeed[] = [{
      id: "example:releases",
      params: {
        channel: { type: "text", title: "Channel", default: "stable" },
        version: { type: "number", title: "Version", default: 1 },
      },
      radar: [{
        id: "release",
        match: { hosts: ["example.com"], paths: ["/releases/:channel(stable|beta)-:version([0-9]{1,3})"] },
      }],
    }]
    const releases = (path: string) => getRadarSuggestions({ url: `https://example.com/releases/${path}` }, feeds)
    expect(releases("beta-42")[0]?.patch.params).toEqual({ channel: "beta", version: 42 })
    expect(releases("unstable-42")).toEqual([])
    expect(releases("beta-42x")).toEqual([])
    expect(releases("beta-1234")).toEqual([])
  })

  it("lets an explicit parameter mapping override or omit a same-name path capture", () => {
    const feeds: RadarFeed[] = [{
      id: "test:topic-params",
      params: { value: { type: "text", title: "Value", default: "default-value" } },
      radar: [{
        id: "topic-params",
        match: { hosts: ["example.com"], paths: ["/topics/:value"] },
        patch: { params: { value: "{{ radar.query.q }}" } },
      }],
    }]
    expect(getRadarSuggestions({ url: "https://example.com/topics/path-value?q=query-value" }, feeds)[0]?.patch.params)
      .toEqual({ value: "query-value" })
    expect(getRadarSuggestions({ url: "https://example.com/topics/path-value" }, feeds)[0]?.patch.params)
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
          id: "test:constrained-param",
          radar: [{ id: "constrained-param", priority: -1, match: { hosts: ["example.com"], paths: ["/topics/:topic(news|sports)"] } }],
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
      "test:constrained-param",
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
      { url: "https://example.com/a/b" },
      [
        {
          id: "test:invalid-path",
          radar: [
            {
              id: "invalid-path",
              match: { hosts: ["example.com"], paths: ["/:id/:id"] },
            },
          ],
        },
      ],
    )).toEqual([])
  })
})

it("preserves semantic title parts through Radar page extraction", () => {
  const feeds: RadarFeed[] = [{
    id: "test:composed",
    radar: [{ id: "profile", match: { hosts: ["example.com"], paths: ["/user"] }, patch: { metadata: {
      title: [{ name: { select: "h1" }, id: "profile" }, "Latest"],
    } } }],
  }]
  const context = { url: "https://example.com/user" }
  const queries = getRadarPlan(context, feeds).pageQueries
  expect(queries).toHaveLength(1)
  expect(getRadarSuggestions(context, feeds)[0]?.patch).not.toHaveProperty("metadata")
  const pageSelections = { [getRadarPageQueryKey(queries[0]!)]: "Alice" }
  expect(getRadarSuggestions({ ...context, pageSelections }, feeds)[0]?.patch.metadata)
    .toMatchObject({ title: [{ name: "Alice" }, "Latest"] })
})

it("rejects Radar title parts without a generated value", () => {
  const feeds = [{
    id: "test:references",
    radar: [{ id: "profile", match: { hosts: ["example.com"], paths: ["/user"] }, patch: { metadata: {
      title: [{ name: { template: { field: "author.name" } } }, { template: "Latest" }],
    } } }],
  }]
  expect(getRadarSuggestions({ url: "https://example.com/user" }, feeds as unknown as RadarFeed[])).toEqual([])
  const manifest = {
    title: "Example",
    color: "blue",
    feeds: [{ id: "references", radar: feeds[0]!.radar, network: [], loader: { type: "rss", url: "https://example.com/feed" } }],
  }
  expect(() => callNative("compileSource", "test", JSON.stringify(manifest))).toThrow(/radar/i)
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
