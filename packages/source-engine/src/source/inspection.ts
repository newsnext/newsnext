import type { FeedInspection } from "@newsnext/sdk/models"
import type { SourceManifestFeed, SourceManifestFeedConfig } from "@newsnext/sdk/source"
import { parseSourceManifest } from "./definition"
import { expandFeedConfig } from "./snippets"

/** Inspect authoring expansion without binding callbacks or running loaders. */
export function inspectSourceFeed(sourceId: string, value: unknown, feedKey: string): FeedInspection {
  const manifest = parseSourceManifest(sourceId, value)
  const feed = manifest.feeds.find(feed => feed.id === feedKey)
  if (!feed) throw new Error(`Feed '${sourceId}:${feedKey}' not found`)
  const { id, ...config } = feed
  return { feedId: `${sourceId}:${id}`, ...traceFeedConfig(config, manifest.snippets ?? {}) }
}

export function traceFeedConfig(feed: Omit<SourceManifestFeed, "id">, snippets: Record<string, SourceManifestFeedConfig>): Omit<FeedInspection, "feedId"> {
  const origins: Record<string, string> = {}
  const omitted: string[] = []
  const pointer = (path: string[]) => path.length ? `/${path.map(key => key.replaceAll("~", "~0").replaceAll("/", "~1")).join("/")}` : ""
  const clear = (path: string) => {
    for (const key of Object.keys(origins)) {
      if (key === path || key.startsWith(`${path}/`)) delete origins[key]
    }
  }
  const assign = (path: string[], value: unknown, origin: string) => {
    if (value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length) {
      for (const [key, child] of Object.entries(value)) assign([...path, key], child, origin)
    } else {
      origins[pointer(path)] = origin
    }
  }
  const expanded = expandFeedConfig(feed, snippets, {
    assign(path, value, origin) {
      const target = pointer(path)
      clear(target)
      for (const key of Object.keys(origins)) {
        if (target.startsWith(`${key}/`)) delete origins[key]
      }
      assign(path, value, origin)
    },
    omit(path) {
      const target = pointer(path)
      clear(target)
      omitted.push(target)
    },
  })
  return { config: expanded as Record<string, unknown>, origins, omitted }
}
