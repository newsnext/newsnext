import type { SourceIdentity } from "@newsnext/sdk/models"
import type { FeedConfig, SourceManifestFeedConfig } from "@newsnext/sdk/source"
import type { SourceRuntime } from "@newsnext/source-engine/types"
import { firstJsonSchemaIssue, resolvedFeedLoaderSchema } from "@newsnext/sdk/schemas"
import { normalizeRequestRules } from "../feed/request-rules"
import { resolveRuntimeFeed } from "../feed/resolver"
import { parseSourceManifest } from "./definition"
import { expandFeedConfig } from "./snippets"

export type SourceModuleImporter = (module: string) => Promise<Record<string, unknown>>

/** Catalog resolution validates references without evaluating author modules. */
export function resolveSourceManifest(sourceId: string, value: unknown, runtime: SourceRuntime, importModule?: SourceModuleImporter, feedKey?: string) {
  const manifest = parseSourceManifest(sourceId, value)
  function bind(config: SourceManifestFeedConfig) {
    const loader = { ...config.loader }
    const references = {
      load: "load" in loader ? loader.load : undefined,
      request: "request" in loader ? loader.request : undefined,
    }
    for (const kind of ["load", "request"] as const) {
      const reference = references[kind]
      if (typeof reference !== "string") continue
      const [module, exportName] = reference.split("#") as [string, string]
      Object.assign(loader, {
        [kind]: async (...args: unknown[]) => {
          if (!importModule) throw new Error("Source callbacks cannot run during catalog resolution")
          const exports = await importModule(module)
          const callback = exports[exportName]
          if (typeof callback !== "function") throw new TypeError(`Source module '${module}' must export function '${exportName}'`)
          return callback(...args)
        },
      })
    }
    return { ...config, loader } as FeedConfig
  }
  const identity: SourceIdentity = {
    title: manifest.title,
    category: manifest.category,
    icon: manifest.icon,
    color: manifest.color,
  }
  const feeds = Object.fromEntries(manifest.feeds.filter(feed => feedKey === undefined || feed.id === feedKey).map(({ id: key, ...feed }) => {
    const id = `${sourceId}:${key}`
    const config = bind(expandFeedConfig(feed, manifest.snippets ?? {}))
    const loaderIssue = firstJsonSchemaIssue(resolvedFeedLoaderSchema, config.loader)
    if (loaderIssue) throw new TypeError(`Invalid Feed '${id}'.loader${loaderIssue.instancePath.replaceAll("/", ".")}: ${loaderIssue.message}`)
    return [key, resolveRuntimeFeed(id, config, identity, runtime)]
  }))
  normalizeRequestRules(Object.values(feeds).flatMap(feed => feed.requestRules ?? []))
  return { feeds }
}
