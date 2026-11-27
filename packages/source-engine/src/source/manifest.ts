import type { SourceIdentity } from "@newsnext/sdk/models"
import type { FeedConfig, SourceManifestFeedConfig } from "@newsnext/sdk/source"
import type { SourceRuntime } from "@newsnext/source-engine/types"
import { feedConfigSchema, firstJsonSchemaIssue } from "@newsnext/sdk/schemas"
import { normalizeRequestRules } from "../feed/request-rules"
import { resolveRuntimeFeed } from "../feed/resolver"
import { resolveSourceUrl } from "../source-url"
import { parseSourceManifest } from "./definition"
import { expandFeedConfig } from "./snippets"

export type SourceModuleImporter = (module: string) => Promise<Record<string, unknown>>

/** Catalog resolution validates references without evaluating author modules. */
export function resolveSourceManifest(sourceId: string, value: unknown, runtime: SourceRuntime, importModule?: SourceModuleImporter, feedKey?: string) {
  const manifest = parseSourceManifest(sourceId, value)
  const baseUrl = manifest.baseUrl
  function bind(config: SourceManifestFeedConfig) {
    const loader: Record<string, unknown> = { ...config.loader }
    for (const kind of ["load", "request"] as const) {
      const reference = loader[kind]
      if (typeof reference !== "string") continue
      const [module, exportName] = reference.split("#") as [string, string]
      loader[kind] = async (...args: unknown[]) => {
        if (!importModule) throw new Error("Source callbacks cannot run during catalog resolution")
        const exports = await importModule(module)
        const callback = exports[exportName]
        if (typeof callback !== "function") throw new TypeError(`Source module '${module}' must export function '${exportName}'`)
        return callback(...args)
      }
    }
    // The expanded loader passed schema validation before its references were bound.
    return { ...config, loader: loader as unknown as FeedConfig["loader"] }
  }
  const identity: SourceIdentity = {
    ...(baseUrl === undefined ? {} : { baseUrl }),
    title: manifest.title,
    category: manifest.category,
    icon: manifest.icon ? resolveSourceUrl(manifest.icon, baseUrl) : manifest.icon,
    color: manifest.color,
  }
  const browserIndependentFeeds = new Set<string>()
  const feeds = Object.fromEntries(manifest.feeds.filter(feed => feedKey === undefined || feed.id === feedKey).map(({ id: key, ...feed }) => {
    const id = `${sourceId}:${key}`
    const expanded = expandFeedConfig(feed, manifest.snippets ?? {})
    const issue = firstJsonSchemaIssue(feedConfigSchema, expanded)
    if (issue) throw new TypeError(`Invalid Feed '${id}'${issue.instancePath.replaceAll("/", ".")}: ${issue.message}`)
    const config = bind(expanded)
    if (config.loader.transport === "native" && !config.secrets?.length
      && config.loader.type !== "custom" && !("request" in config.loader && config.loader.request)) {
      browserIndependentFeeds.add(key)
    }
    return [key, resolveRuntimeFeed(id, config, identity, runtime)]
  }))
  normalizeRequestRules(Object.values(feeds).flatMap(feed => feed.requestRules ?? []))
  return { feeds, browserIndependentFeeds }
}
