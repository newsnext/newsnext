import type { FeedImageProxyOptions, FeedNetworkRule, FeedRadarRule } from "@newsnext/sdk/models"
import type { FeedConfig } from "@newsnext/sdk/source"
import type { FeedExecutionContext } from "../../test/types"

import { createFetch } from "@newsnext/sdk/fetch"
import { describe, expect, it } from "bun:test"
import { resolveSource, unexpectedExec } from "../../test/runtime"
import { resolveFeedMetadata } from "../feed/metadata"

function createLoaderContext(): FeedExecutionContext {
  const signal = new AbortController().signal
  return {
    fetch: createFetch({ signal }),
    exec: unexpectedExec,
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
    network: [],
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
    feeds: [{ id: "test", ...config }],
  })
}

describe("source templates", () => {
  it("resolves Source metadata definitions without retaining the base or rewriting output URLs", async () => {
    const source = resolveSource("test", { baseUrl: "https://example.com/", title: "Source", color: "blue", snippets: { common: {

    } }, feeds: [{ use: ["common"], id: "latest", network: [], metadata: {
      title: [{ name: "Feed", icon: "/badge.png", url: "/latest" }],
      icon: "/badge.png",
      url: "/latest",
    }, loader: {
      type: "custom",
      load: async () => ({
        items: [{
          title: "Item",
          url: "/items/1",
          content: { html: "<a href=\"../story\">Story</a><img src=\"/image.png\" alt=\"Image\">" },
        }],
      }),
    } }] })
    const latest = requireFeed(source.feeds.latest, "latest")

    expect(latest).not.toHaveProperty("baseUrl")
    expect(resolveFeedMetadata(latest)).toMatchObject({
      title: [{ name: "Feed" }],
      icon: "https://example.com/badge.png",
      url: "https://example.com/latest",
    })
    await expect(latest.loader({}, createLoaderContext())).resolves.toEqual({
      items: [{
        title: ["Item"],
        url: "/items/1",
        content: { markdown: "[Story](../story)![Image](/image.png)" },
      }],
    })
  })

  it("validates loader output with a configured request base URL", async () => {
    const source = resolveSource("test", { baseUrl: "https://example.com/", title: "Source", color: "blue", snippets: { common: {

    } }, feeds: [{ use: ["common"], id: "latest", network: [], loader: {
      type: "custom",
      load: async () => ({ items: [{ title: "Item", url: "" }] }),
    } }] })
    const latest = requireFeed(source.feeds.latest, "latest")

    await expect(latest.loader({}, createLoaderContext())).rejects.toThrow(
      "items[0].url must be a non-empty string",
    )
  })

  it("preserves explicit network rules without inferring origins from the loader", () => {
    const source = {
      baseUrl: "https://api.example.com/v1/",
      title: "Source",
      color: "blue",
      feeds: [{ id: "latest", loader: { type: "rss", url: "/items" } }],
    }
    expect(() => resolveSource("test", source)).toThrow(/network/)
    const latest = requireFeed(resolveSource("test", {
      ...source,
      feeds: [{ ...source.feeds[0], network: [] }],
    }).feeds.latest, "latest")
    expect(latest.network).toEqual([])
  })

  it("preserves source icon data URLs during expansion", () => {
    const icon = "data:image/svg+xml,%3Csvg%2F%3E"
    const source = resolveSource("test", {
      title: "Source",
      icon,
      color: "blue",
      feeds: [{
        id: "test",
        network: [],
        loader: {
          type: "custom",
          load: async () => ({ items: [] }),
        },
      }],
    })

    const feed = requireFeed(source.feeds.test, "test")
    expect(feed.source.icon).toBe(icon)
  })

  it("expands Source snippets before resolving Feeds", () => {
    const source = resolveSource("test", {
      title: "Source",
      category: "social",
      icon: "https://icons.folo.is/example.com",
      color: "blue",
      snippets: { common: {
        network: [{ host: "api.example.com" }],
        metadata: {
          url: "https://example.com",
        },
        radar: [
          {
            id: "default",
            match: { hosts: ["example.com"] },
          },
        ],
      } },
      feeds: [{ use: ["common"], id: "inherited", loader: {
        type: "custom",
        load: async () => ({ items: [] }),
      } }, { use: ["common"], id: "overridden", metadata: {
        title: [{ name: "Override" }],
      }, radar: [], loader: {
        type: "custom",
        load: async () => ({ items: [] }),
      }, network: [{ host: "override.example.com" }] }],
    })

    expect(source.feeds.inherited).toMatchObject({
      version: 2,
      network: [{ host: "api.example.com" }],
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
      network: [{ host: "override.example.com" }],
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
      feeds: [{
        id: "test",
        network: [],
        metadata: {
          title: [{ name: "Feed", url: "https://example.com/source" }],
          url: "https://example.com/source",
        },
        loader: {
          type: "rss",
          url: "https://example.com/feed.xml",
        },
      }],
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

  it("inherits declared secrets independently of network authorization", () => {
    const source = resolveSource("test", {
      title: "Source",
      category: "social",
      color: "blue",
      snippets: { common: {
        secrets: [
          {
            key: "shared",
            type: "cookie",
            origin: "https://account.example.com",
            itemKey: "shared",
          },
        ],
      } },
      feeds: [{ use: ["common"], id: "test", loader: {
        type: "custom",
        load: async () => ({ items: [] }),
      }, network: [{ host: "api.example.com", transport: "extension.fetch" }] }],
    })

    const feed = requireFeed(source.feeds.test, "test")
    expect(feed.secrets).toHaveLength(1)
    expect(feed.network).toEqual([{ host: "api.example.com", transport: "extension.fetch" }])
  })

  it("validates network targets, credentials, image proxy options and duplicates", () => {
    const rule = { host: "example.com", transport: "extension.fetch", credentials: "include" } satisfies FeedNetworkRule
    const resolveRules = (network: FeedNetworkRule[], imageProxy?: FeedImageProxyOptions[]) => resolveSource("test", {
      title: "Source",
      color: "blue",
      snippets: { common: { network, imageProxy } },
      feeds: [{ use: ["common"], id: "test", loader: { type: "rss", url: "https://example.com/feed.xml" } }],
    })
    expect(resolveRules([rule]).feeds.test?.network).toEqual([rule])
    expect(() => resolveRules([{ ...rule, transport: "direct" }])).toThrow(/requires extension.fetch/)
    const render = { host: rule.host, transport: "extension.render", waitFor: "article a" } satisfies FeedNetworkRule
    expect(resolveRules([render]).feeds.test?.network).toEqual([render])
    const defaultRender = { host: rule.host, transport: "extension.render" } satisfies FeedNetworkRule
    expect(resolveRules([defaultRender]).feeds.test?.network).toEqual([defaultRender])
    expect(() => resolveRules([{ ...defaultRender, scheme: "http" }])).toThrow(/exact HTTPS host/)
    // @ts-expect-error Rendering always uses the selected browser session.
    expect(() => resolveRules([{ ...render, credentials: "include" }])).toThrow(/network\.0\.(credentials|transport)/)
    expect(() => resolveRules([{ ...render, methods: ["POST"] }])).toThrow(/GET/)
    expect(() => resolveRules([{ ...render, host: "*.example.com" }])).toThrow(/exact HTTPS host/)
    expect(() => resolveRules([{ ...render, transport: "extension.fetch" }])).toThrow(/transport|waitFor/)
    // @ts-expect-error Render opens the requested URL directly.
    expect(() => resolveRules([{ ...render, context: "https://example.com" }])).toThrow(/network\.0\.(context|transport)/)
    const tab = { host: rule.host, transport: "extension.fetch", context: "https://page.example/" } satisfies FeedNetworkRule
    expect(resolveRules([tab]).feeds.test?.network).toEqual([tab])
    expect(() => resolveRules([{ ...tab, context: "tab" }])).toThrow(/context/)
    expect(() => resolveRules([{ ...tab, context: "https://user:pass@page.example/" }])).toThrow(/context/)
    expect(() => resolveRules([{ ...tab, transport: "direct" }])).toThrow(/context/)
    expect(() => resolveRules([rule, rule])).toThrow(/duplicate request selector/)
    expect(() => resolveRules([{ ...rule, scheme: "https" }, rule])).toThrow(/duplicate request selector/)
    expect(() => resolveRules([{ ...rule, methods: ["GET"] }, rule])).toThrow(/duplicate request selector/)
    expect(() => resolveRules([{ ...rule, host: "*.example.com" }])).toThrow(/exact HTTPS host/)
    expect(() => resolveRules([{ ...rule, scheme: "http" }])).toThrow(/exact HTTPS host/)
    expect(() => resolveRules([{ host: "*.example.com", scheme: "http" }])).toThrow(/default HTTPS port/)
    expect(() => resolveRules([{ host: "*.example.com:8443" }])).toThrow(/default HTTPS port/)
    expect(() => resolveRules([{ host: ".example.com" }])).toThrow(/canonical host/)
    expect(() => resolveRules([{ host: "api.*.example.com" }])).toThrow(/canonical host/)
    expect(() => resolveRules([{ host: "https://example.com" }])).toThrow(/canonical host/)
    expect(() => resolveRules([{ ...rule, pathPrefix: "/items/../" }])).toThrow(/normalized literal path/)
    const imageProxy: FeedImageProxyOptions[] = [{ host: "*.example.com", transport: "extension.fetch", headers: { Referer: "https://example.com/" } }]
    expect(resolveRules([rule], imageProxy).feeds.test?.imageProxy).toEqual(imageProxy)
    expect(() => resolveRules([rule], [...imageProxy, ...imageProxy])).toThrow(/duplicate request selector/)
    expect(() => resolveRules([rule], [{ ...imageProxy[0]!, credentials: "include" }])).toThrow(/exact HTTPS host/)
    expect(() => resolveRules([rule], [{ ...tab, context: "file:///tmp/test" }])).toThrow(/context/)
    expect(() => resolveRules([rule], [{ host: rule.host, headers: { Cookie: "session=value" } }])).toThrow(/invalid or duplicate header/)
  })

  it("rejects removed vars and source template paths", () => {
    for (const patch of [
      { vars: { endpoint: "https://example.com" } },
      { loader: { type: "rss", url: "{{ source.vars.endpoint }}/feed.xml" } },
    ]) {
      expect(() => resolveSource("test", {
        title: "Source",
        color: "blue",
        feeds: [{ id: "feed", network: [], loader: { type: "rss", url: "https://example.com/feed.xml" }, ...patch }],
      })).toThrow()
    }
  })

  it("restricts Radar parameter templates to URL variables", () => {
    expect(() => resolveTestFeed(createFeedConfig([
      {
        id: "test",
        match: { hosts: ["example.com"] },
        patch: {
          params: {
            value: "{{ feed.params.value }}",
          },
          metadata: {
            description: {
              select: [".profile .bio", ".bio"],
              transform: "normalize_whitespace",
            },
          },
        },
      },
    ]))).toThrow("Template path \"feed.params.value\" is not available")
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

  it.each(["123", ""])("rejects unsafe parameter validation regexes with default %j", (value) => {
    expect(() => resolveTestFeed({
      ...createFeedConfig([]),
      params: {
        id: {
          type: "text",
          title: "ID",
          default: value,
          validate: { regex: "^(a+)+$" },
        },
      },
    })).toThrow("params.id.validate.regex is invalid")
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
      ".metadata.badge",
    )

    expect(() => resolveTestFeed({
      ...createFeedConfig([]),
      metadata: {
        title: [{ name: "Test" }],
        color: "red",
      },
    } as unknown as FeedConfig)).toThrow(
      ".metadata.color",
    )
  })

  it("allows parsed parameters and page data in Radar metadata templates", () => {
    expect(() => resolveTestFeed(createFeedConfig([
      {
        id: "test",
        match: { hosts: ["example.com"] },
        patch: {
          params: {
            value: "{{ radar.query.value ?? radar.path.value }}",
          },
          metadata: {
            title: [{ name: "{{ radar.page.title ?? feed.params.value }}" }],
            description: {
              select: ".bio",
              template: "{{ field.value }}",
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
            value: "{{ radar.path.value }}",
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
      ".radar.0.patch.metadata.title",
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
      ".metadata.type",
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
      ".metadata.category",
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
      feeds: [{ id: "latest", network: [], loader: { type: "rss", url: "https://example.com/feed" } }],
    })).toThrow(
      "color",
    )

    expect(() => resolveSource("test", {
      title: "Source",
      color: "invalid",
      feeds: [{ id: "latest", network: [], loader: { type: "rss", url: "https://example.com/feed" } }],
    })).toThrow(
      "color",
    )
  })

  it("validates source authoring containers and IDs at runtime", () => {
    expect(() => resolveSource("test", {
      title: "Source",
      color: "blue",
      feeds: [],
    })).toThrow("/feeds': minItems")

    expect(() => resolveSource("test", {
      title: "Source",
      category: "social",
      color: "blue",
      snippets: { common: "invalid" },
      feeds: [{ use: ["common"], id: "latest", network: [], loader: { type: "rss", url: "https://example.com/feed" } }],
    })).toThrow(
      "snippets",
    )

    expect(() => resolveSource("test", {
      title: "Source",
      category: "social",
      color: "blue",
      feeds: [{
        id: "invalid:id",
        network: [],
        loader: {
          type: "rss",
          url: "https://example.com/feed.xml",
        },
      }],
    })).toThrow(
      "/feeds/0/id",
    )
  })

  it("rejects source overrides for source presentation metadata", () => {
    const source = {
      title: "Source",
      category: "social",
      icon: "source-icon",
      color: "blue",
      feeds: [{
        id: "latest",
        network: [],
        metadata: {
          badge: "source-icon",
        },
        loader: {
          type: "rss",
          url: "https://example.com/feed.xml",
        },
      }],
    }

    expect(() => resolveSource("test", source)).toThrow(
      ".metadata.badge",
    )
  })

  it("rejects invalid Feed versions and unknown configuration", () => {
    const createSource = (version: unknown) => ({
      title: "Test Source",
      color: "blue",
      feeds: [{
        id: "latest",
        network: [],
        version,
        loader: {
          type: "rss",
          url: "https://example.com/feed.xml",
        },
      }],
    })

    expect(() => resolveSource("test", createSource(0)))
      .toThrow("version")
    expect(() => resolveSource("test", createSource(1.5)))
      .toThrow("version")
    expect(() => resolveSource("test", {
      ...createSource(undefined),
      feeds: [{
        id: "latest",
        network: [],
        unknown: true,
        loader: {
          type: "rss",
          url: "https://example.com/feed.xml",
        },
      }],
    })).toThrow(".unknown")
  })
})
