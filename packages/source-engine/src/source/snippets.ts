import type { SourceManifestFeed, SourceManifestFeedConfig } from "@newsnext/sdk/source"

/** Expand validated authoring input: the common _ fragment and explicitly selected authoring fragments before runtime Feed resolution. */
export function expandFeedConfig(
  feed: Omit<SourceManifestFeed, "id">,
  snippets: Record<string, SourceManifestFeedConfig>,
): SourceManifestFeedConfig {
  const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value)
  const merge = (base: unknown, value: unknown): unknown => {
    if (value === undefined) return base
    if (!record(base) || !record(value)) return value
    return Object.fromEntries([...new Set([...Object.keys(base), ...Object.keys(value)])].map(key => [key, merge(base[key], value[key])]))
  }
  const remove = (value: unknown, path: string[], index = 0): unknown => {
    const key = path[index]!
    if (!record(value) || !Object.hasOwn(value, key)) return value
    const result = { ...value }
    if (index === path.length - 1) {
      delete result[key]
    } else {
      result[key] = remove(value[key], path, index + 1)
    }
    return result
  }
  const { use = [], omit = [], ...config } = feed
  let expanded = merge({}, snippets._ ?? {}) as SourceManifestFeedConfig
  for (const name of use) {
    expanded = merge(expanded, snippets[name]) as SourceManifestFeedConfig
  }
  expanded = merge(expanded, config) as SourceManifestFeedConfig
  for (const path of omit) expanded = remove(expanded, path.split(".")) as SourceManifestFeedConfig
  return expanded
}
