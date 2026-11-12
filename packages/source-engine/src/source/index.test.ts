import type { FeedRadarRule, FeedRequestRule } from "@newsnext/sdk/models"
import type { FeedConfig, FeedLoaderContext } from "@newsnext/sdk/source"

import { createFetch } from "@newsnext/sdk/fetch"
import { describe, expect, it } from "vitest"
import { resolveSource } from "../../test/runtime"
import { resolveFeedMetadata } from "../feed/metadata"

function createLoaderContext(): FeedLoaderContext {
  const signal = new AbortController().signal
  return {
    fetch: createFetch({ signal }),
    secrets: {},
    signal,
  }
}

function requireFeed<T>(feed: T | undefined, id: string): T {
  if (feed === undefined) {
    throw new Error(`Expected resolved source: ${id}`)
  }
  return feed
}

function createFeedConfig(radar: NonNullable<FeedConfig["radar"]>): FeedConfig {
  return {
    metadata: {
      title: [{ name: "Test" }],
    },
    radar,
    params: { value: { type: "text", title: "Value", default: "test" } },
    loader: {
      type: "json",
      url: "https://example.com/items",
      fields: {
        title: "title",
        url: "url",
      },
    },
  }
}

function resolveTestFeed(config: FeedConfig): void {
  resolveSource("test", {
    title: "Test",
    category: "social",
    icon: "source-icon",
    color: "blue",
    feeds: { test: config },
  })
}

describe("source template vars", () => {
  it("inherits a base URL and resolves relative source URLs", async () => {
    const source = resolveSource("test", {
      title: "Source",
      color: "blue",
      defaults: {
        baseUrl: "https://example.com/",
        capabilities: {
          network: [],
        },
      },
      feeds: {
        latest: {
          metadata: {
            title: [{ name: "Feed", icon: "/badge.png", url: "/latest" }],
            icon: "/badge.png",
            url: "/latest",
          },
          loader: {
            type: "custom",
            load: async () => ({
              items: [{
                title: "Item",
                url: "/items/1",
              }],
            }),
          },
        },
      },
    })
    const latest = requireFeed(source.feeds.latest, "latest")

    expect(latest.baseUrl).toBe("https://example.com/")
    expect(resolveFeedMetadata(latest)).toMatchObject({
      title: [{ name: "Feed" }],
      icon: "https://example.com/badge.png",
      url: "https://example.com/latest",
    })
    await expect(latest.loader({}, createLoaderContext())).resolves.toEqual({
      items: [{
        title: ["Item"],
        url: "https://example.com/items/1",
      }],
    })
  })

  it("validates loader output before resolving relative URLs", async () => {
    const source = resolveSource("test", {
      title: "Source",
      color: "blue",
      defaults: {
        baseUrl: "https://example.com/",
        capabilities: { network: [] },
      },
      feeds: {
        latest: {
          loader: {
            type: "custom",
            load: async () => ({ items: [{ title: "Item", url: "" }] }),
          },
        },
      },
    })
    const latest = requireFeed(source.feeds.latest, "latest")

    await expect(latest.loader({}, createLoaderContext())).rejects.toThrow(
      "items[0].url must be a non-empty string",
    )
  })

  it("infers structured loader capabilities from a relative request URL", () => {
    const source = resolveSource("test", {
      title: "Source",
      color: "blue",
      defaults: {
        baseUrl: "https://api.example.com/v1/",
      },
      feeds: {
        latest: {
          loader: {
            type: "json",
            url: "items",
            fields: {
              title: "title",
              url: "url",
            },
          },
        },
      },
    })

    const latest = requireFeed(source.feeds.latest, "latest")
    expect(latest.capabilities.network).toEqual(["api.example.com"])
  })

  it("preserves source icon data URLs during expansion", () => {
    const icon = "data:image/svg+xml,%3Csvg%2F%3E"
    const source = resolveSource("test", {
      title: "Source",
      icon,
      color: "blue",
      feeds: {
        test: {
          loader: {
            type: "custom",
            load: async () => ({ items: [] }),
          },
        },
      },
    })

    const feed = requireFeed(source.feeds.test, "test")
    expect(feed.source.icon).toBe(icon)
  })

  it("assigns Source defaults before resolving Feeds", () => {
    const source = resolveSource("test", {
      title: "Source",
      category: "social",
      icon: "https://icons.folo.is/example.com",
      color: "blue",
      defaults: {
        capabilities: {
          network: ["api.example.com"],
          cookies: ["account.example.com"],
        },
        metadata: {
          url: "https://example.com",
        },
        radar: [
          {
            id: "default",
            match: { hosts: ["example.com"] },
          },
        ],
      },
      feeds: {
        inherited: {
          loader: {
            type: "custom",
            load: async () => ({ items: [] }),
          },
        },
        overridden: {
          metadata: {
            title: [{ name: "Override" }],
          },
          radar: [],
          loader: {
            type: "custom",
            load: async () => ({ items: [] }),
          },
          capabilities: {
            network: ["override.example.com"],
          },
        },
      },
    })

    expect(source.feeds.inherited).toMatchObject({
      version: 2,
      capabilities: {
        network: ["api.example.com"],
        cookies: ["account.example.com"],
      },
      metadata: {
        url: "https://example.com",
      },
      source: {
        icon: "https://icons.folo.is/example.com",
        color: "blue",
      },
      radar: [
        {
          id: "default",
        },
      ],
    })
    expect(source.feeds.overridden).toMatchObject({
      version: 2,
      capabilities: {
        network: ["override.example.com"],
        cookies: ["account.example.com"],
      },
      metadata: {
        title: [{ name: "Override" }],
        url: "https://example.com",
      },
      source: {
        icon: "https://icons.folo.is/example.com",
        color: "blue",
      },
      radar: [],
    })
  })

  it("resolves source metadata from the metadata object", () => {
    const source = resolveSource("test", {
      title: "Source",
      category: "social",
      icon: "https://icons.folo.is/example.com",
      color: "blue",
      feeds: {
        test: {
          metadata: {
            title: [{ name: "Feed", url: "https://example.com/source" }],
            url: "https://example.com/source",
          },
          loader: {
            type: "rss",
            url: "https://example.com/feed.xml",
          },
        },
      },
    })

    expect(source.feeds.test).toMatchObject({
      metadata: {
        title: [{ name: "Feed", url: "https://example.com/source" }],
        url: "https://example.com/source",
      },
      source: {
        icon: "https://icons.folo.is/example.com",
        color: "blue",
      },
    })
  })

  it("inherits source default secrets into capabilities", () => {
    const source = resolveSource("test", {
      title: "Source",
      category: "social",
      color: "blue",
      defaults: {
        secrets: [
          {
            key: "shared",
            type: "cookie",
            origin: "https://account.example.com",
            itemKey: "shared",
          },
        ],
      },
      feeds: {
        test: {
          loader: {
            type: "custom",
            load: async () => ({ items: [] }),
          },
          capabilities: {
            network: [],
          },
        },
      },
    })

    const feed = requireFeed(source.feeds.test, "test")
    expect(feed.secrets).toHaveLength(1)
    expect(feed.capabilities.cookies).toEqual(["account.example.com"])
  })

  it("inherits source request rules", () => {
    const requestRule = {
      action: {
        type: "modifyHeaders",
        requestHeaders: [
          {
            header: "Referer",
            operation: "set",
            value: "https://example.com/",
          },
        ],
      },
      condition: {
        requestDomains: ["example.com"],
      },
    } satisfies FeedRequestRule
    const source = resolveSource("test", {
      title: "Source",
      category: "social",
      color: "blue",
      defaults: {
        requestRules: [requestRule],
      },
      feeds: {
        test: {
          loader: {
            type: "rss",
            url: "https://example.com/feed.xml",
          },
        },
      },
    })

    const feed = requireFeed(source.feeds.test, "test")
    expect(feed.requestRules).toEqual([requestRule])
  })

  it("checks request rule capabilities and total header modifications after schema validation", () => {
    const resolveRules = (requestRules: FeedRequestRule[]) => resolveSource("test", {
      title: "Source",
      color: "blue",
      defaults: { requestRules },
      feeds: { test: { loader: { type: "rss", url: "https://example.com/feed.xml" } } },
    })
    expect(() => resolveRules([{ action: { type: "block" }, condition: { requestDomains: ["other.test"] } }])).toThrow(/undeclared domain/)
    expect(() => resolveRules([{ action: { type: "modifyHeaders" }, condition: { requestDomains: ["example.com"] } }])).toThrow(/invalid header modifications/)
    const headers = Array.from({ length: 3 }, (_, index) => ({ header: `X-Field-${index}`, operation: "remove" as const }))
    expect(() => resolveRules([{ action: { type: "modifyHeaders", requestHeaders: headers, responseHeaders: headers }, condition: { requestDomains: ["example.com"] } }])).toThrow(/invalid header modifications/)
    expect(() => resolveRules([{ action: { type: "modifyHeaders", requestHeaders: headers, responseHeaders: headers.slice(0, 2) }, condition: { requestDomains: ["example.com"] } }])).not.toThrow()
  })

  it("inherits source vars and allows source overrides", () => {
    const source = resolveSource("test", {
      title: "Source",
      category: "social",
      color: "blue",
      defaults: {
        vars: {
          endpoint: {
            origin: "https://source.example",
            version: "v1",
          },
        },
      },
      feeds: {
        inherited: {
          loader: {
            type: "rss",
            url: "{{ source.vars.endpoint.origin }}/feed.xml",
          },
        },
        overridden: {
          vars: {
            endpoint: {
              version: "v2",
              optional: null,
            },
          },
          loader: {
            type: "rss",
            url: "{{ source.vars.endpoint.origin }}/{{ source.vars.endpoint.version }}/feed.xml",
          },
        },
      },
    })
    const inherited = requireFeed(source.feeds.inherited, "inherited")
    const overridden = requireFeed(source.feeds.overridden, "overridden")

    expect(inherited.capabilities.network).toEqual(["source.example"])
    expect(overridden.capabilities.network).toEqual(["source.example"])
    expect(inherited.vars).toEqual({
      endpoint: {
        origin: "https://source.example",
        version: "v1",
      },
    })
    expect(overridden.vars).toEqual({
      endpoint: {
        origin: "https://source.example",
        version: "v2",
        optional: null,
      },
    })
  })

  it("restricts Radar parameter templates to URL variables", () => {
    expect(() => resolveTestFeed(createFeedConfig([
      {
        id: "test",
        match: { hosts: ["example.com"] },
        patch: {
          params: {
            value: "{{ scope.params.value }}",
          },
          metadata: {
            description: {
              select: [".profile .bio", ".bio"],
              transform: "normalize_whitespace",
            },
          },
        },
      },
    ]))).toThrow("Template path \"scope.params.value\" is not available")
  })

  it("rejects unsupported Radar match fields", () => {
    expect(() => resolveTestFeed(createFeedConfig([{
      id: "test",
      match: {
        hosts: ["example.com"],
        url: { regex: "/users/" },
      },
    } as unknown as FeedRadarRule]))).toThrow("radar.0.match.url")
  })

  it("rejects unsupported Radar locations", () => {
    expect(() => resolveTestFeed(createFeedConfig([{
      id: "test",
      match: {
        hosts: ["example.com"],
        location: "fragment",
      },
    } as unknown as FeedRadarRule]))).toThrow("radar.0.match.location")
  })

  it("rejects Radar-side parameter validation", () => {
    expect(() => resolveTestFeed(createFeedConfig([{
      id: "test",
      match: {
        hosts: ["example.com"],
        paths: [{
          path: "/users/:id",
          params: { id: { format: "digits" } },
        }],
      },
    } as unknown as FeedRadarRule]))).toThrow("radar.0.match.paths.0")

    expect(() => resolveTestFeed(createFeedConfig([{
      id: "test",
      match: {
        hosts: ["example.com"],
        query: { id: { format: "digits" } },
      },
    } as unknown as FeedRadarRule]))).toThrow("radar.0.match.query")
  })

  it("rejects unsafe parameter validation regexes", () => {
    expect(() => resolveTestFeed({
      ...createFeedConfig([]),
      params: {
        id: {
          type: "text",
          title: "ID",
          default: "123",
          validate: { regex: "^(a+)+$" },
        },
      },
    })).toThrow("test:test.params.id.validate.regex is invalid")
  })

  it("does not compile template syntax in non-template source fields", () => {
    expect(() => resolveTestFeed({
      ...createFeedConfig([]),
      params: {
        value: {
          type: "text",
          title: "Literal {{ label }}",
          default: "",
        },
      },
    })).not.toThrow()
  })

  it("rejects source presentation fields in source metadata", () => {
    expect(() => resolveTestFeed({
      ...createFeedConfig([]),
      metadata: {
        title: [{ name: "Test" }],
        badge: "source-icon",
      },
    } as unknown as FeedConfig)).toThrow(
      "feeds.test.metadata.badge",
    )

    expect(() => resolveTestFeed({
      ...createFeedConfig([]),
      metadata: {
        title: [{ name: "Test" }],
        color: "red",
      },
    } as unknown as FeedConfig)).toThrow(
      "feeds.test.metadata.color",
    )
  })

  it("allows parsed parameters and page data in Radar metadata templates", () => {
    expect(() => resolveTestFeed(createFeedConfig([
      {
        id: "test",
        match: { hosts: ["example.com"] },
        patch: {
          params: {
            value: "{{ scope.query.value ?? scope.path.value }}",
          },
          metadata: {
            title: [{ name: "{{ scope.page.title ?? scope.params.value }}" }],
            description: {
              select: ".bio",
              template: "{{ scope.value }}",
            },
          },
        },
      },
    ]))).not.toThrow()
  })

  it("allows parameterized Radar rules without title metadata", () => {
    const config = createFeedConfig([
      {
        id: "test",
        match: {
          hosts: ["example.com"],
          paths: ["/topics/:value"],
        },
        patch: {
          params: {
            value: "{{ scope.path.value }}",
          },
        },
      },
    ])
    config.params = {
      value: {
        type: "text",
        title: "Value",
        default: "",
      },
    }

    expect(() => resolveTestFeed(config)).not.toThrow()
  })

  it("rejects invalid Radar HTML fields", () => {
    expect(() => resolveTestFeed(createFeedConfig([
      {
        id: "test",
        match: { hosts: ["example.com"] },
        patch: {
          metadata: {
            title: [{ name: {
              select: [".page-title", 42],
            } }],
          },
        },
      },
    ] as unknown as FeedRadarRule[]))).toThrow(
      "feeds.test.radar.0.patch.metadata.title",
    )

    expect(() => resolveTestFeed(createFeedConfig([
      {
        id: "test",
        match: { hosts: ["example.com"] },
        patch: {
          metadata: {
            description: {
              select: ".bio",
              attr: "invalid attribute",
            },
          },
        },
      },
    ]))).toThrow(
      "test:test.radar.0.patch.metadata.description.attr has an invalid attribute name",
    )
  })

  it.each([0.1, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
    "rejects invalid Radar priority %s",
    (priority) => {
      expect(() => resolveTestFeed(createFeedConfig([{
        id: "test",
        match: { hosts: ["example.com"] },
        priority,
      }]))).toThrow(/radar\.0\.priority/)
    },
  )

  it("allows Radar to override source-owned presentation metadata", () => {
    const radar = [
      {
        id: "test",
        match: { hosts: ["example.com"] },
        patch: {
          metadata: {
            title: [{ name: "Feed", icon: "https://example.com/badge.png", url: "https://example.com/dynamic" }, "Dynamic title"],
            icon: "https://example.com/badge.png",
            description: "Dynamic description",
            url: "https://example.com/dynamic",
          },
        },
      },
    ] satisfies FeedRadarRule[]

    expect(() => resolveTestFeed(createFeedConfig(radar))).not.toThrow()
  })

  it.each(["list", "ranking"] as const)("allows the %s presentation type", (type) => {
    expect(() => resolveTestFeed({
      ...createFeedConfig([]),
      metadata: {
        type,
      },
    })).not.toThrow()

    expect(() => resolveTestFeed(createFeedConfig([
      {
        id: "test",
        match: { hosts: ["example.com"] },
        patch: {
          metadata: {
            type,
          },
        },
      },
    ] satisfies FeedRadarRule[]))).not.toThrow()
  })

  it("rejects an unsupported source presentation type", () => {
    expect(() => resolveTestFeed({
      ...createFeedConfig([]),
      metadata: {
        type: "timeline",
      },
    } as unknown as FeedConfig)).toThrow(
      "feeds.test.metadata.type",
    )

    expect(() => resolveTestFeed(createFeedConfig([{
      id: "test",
      match: { hosts: ["example.com"] },
      patch: { metadata: {
        type: "timeline",
      } },
    }] as unknown as FeedRadarRule[]))).toThrow(
      "test:test.radar.0.patch.metadata.type must be \"list\" or \"ranking\"",
    )
  })

  it("rejects source metadata overrides in source and Radar metadata", () => {
    expect(() => resolveTestFeed({
      ...createFeedConfig([]),
      metadata: {
        title: [{ name: "Test" }],
        category: "social",
      },
    } as unknown as FeedConfig)).toThrow(
      "feeds.test.metadata.category",
    )

    expect(() => resolveTestFeed(createFeedConfig([
      {
        id: "test",
        match: { hosts: ["example.com"] },
        patch: {
          metadata: {
            category: "social",
          },
        },
      },
    ] as unknown as FeedRadarRule[]))).toThrow(
      "metadata.category",
    )

    expect(() => resolveTestFeed(createFeedConfig([
      {
        id: "test",
        match: { hosts: ["example.com"] },
        patch: {
          metadata: {
            badge: "injected-icon",
          },
        },
      },
    ] as unknown as FeedRadarRule[]))).toThrow(
      "metadata.badge",
    )

    expect(() => resolveTestFeed(createFeedConfig([
      {
        id: "test",
        match: { hosts: ["example.com"] },
        patch: {
          metadata: {
            color: "red",
          },
        },
      },
    ] as unknown as FeedRadarRule[]))).toThrow(
      "metadata.color",
    )
  })

  it("does not expose source metadata to Radar templates", () => {
    expect(() => resolveTestFeed(createFeedConfig([
      {
        id: "test",
        match: { hosts: ["example.com"] },
        patch: {
          metadata: {
            title: [{ name: "{{ source.title }}" }],
          },
        },
      },
    ]))).toThrow("Template path \"source.title\" is not available")
  })
})

describe("source Source validation", () => {
  it("requires valid source color metadata", () => {
    expect(() => resolveSource("test", {
      title: "Source",
      feeds: { latest: { loader: { type: "rss", url: "https://example.com/feed" } } },
    })).toThrow(
      "color",
    )

    expect(() => resolveSource("test", {
      title: "Source",
      color: "invalid",
      feeds: { latest: { loader: { type: "rss", url: "https://example.com/feed" } } },
    })).toThrow(
      "color",
    )
  })

  it("validates source authoring containers and IDs at runtime", () => {
    expect(() => resolveSource("test", {
      title: "Source",
      color: "blue",
      feeds: {},
    })).toThrow("feed count")

    expect(() => resolveSource("test", {
      title: "Source",
      category: "social",
      color: "blue",
      defaults: "invalid",
      feeds: { latest: { loader: { type: "rss", url: "https://example.com/feed" } } },
    })).toThrow(
      "defaults",
    )

    expect(() => resolveSource("test", {
      title: "Source",
      category: "social",
      color: "blue",
      feeds: {
        "invalid:id": {
          loader: {
            type: "rss",
            url: "https://example.com/feed.xml",
          },
        },
      },
    })).toThrow(
      "invalid:id",
    )
  })

  it("rejects source overrides for source presentation metadata", () => {
    const source = {
      title: "Source",
      category: "social",
      icon: "source-icon",
      color: "blue",
      feeds: {
        latest: {
          metadata: {
            badge: "source-icon",
          },
          loader: {
            type: "rss",
            url: "https://example.com/feed.xml",
          },
        },
      },
    }

    expect(() => resolveSource("test", source)).toThrow(
      "feeds.latest.metadata.badge",
    )
  })

  it("rejects invalid Feed versions and unknown configuration", () => {
    const createSource = (version: unknown) => ({
      title: "Test Source",
      color: "blue",
      feeds: {
        latest: {
          version,
          loader: {
            type: "rss",
            url: "https://example.com/feed.xml",
          },
        },
      },
    })

    expect(() => resolveSource("test", createSource(0)))
      .toThrow("version")
    expect(() => resolveSource("test", createSource(1.5)))
      .toThrow("version")
    expect(() => resolveSource("test", {
      ...createSource(undefined),
      feeds: {
        latest: {
          unknown: true,
          loader: {
            type: "rss",
            url: "https://example.com/feed.xml",
          },
        },
      },
    })).toThrow("feeds.latest.unknown")
  })
})
