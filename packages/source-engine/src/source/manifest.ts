import type { SourceIdentity } from "@newsnext/sdk/models"
import type { FeedConfig, SourceManifest, SourceManifestFeedConfig } from "@newsnext/sdk/source"
import type { SourceRuntime } from "@newsnext/source-engine/types"
import { firstJsonSchemaIssue, resolvedFeedLoaderSchema, sourceManifestSchema } from "@newsnext/sdk/schemas"
import { normalizeRequestRules } from "../feed/request-rules"
import { assignFeedDefaults, resolveRuntimeFeed } from "../feed/resolver"
import { normalizeSourceManifest } from "./definition"
import { isValidIdSegment, parseQualifiedFeedId } from "./validation"

export type SourceModuleImporter = (module: string) => Promise<Record<string, unknown>>

/** Catalog resolution validates references without evaluating author modules. */
export function resolveSourceManifest(sourceId: string, value: unknown, runtime: SourceRuntime, importModule?: SourceModuleImporter, feedKey?: string) {
  if (!isValidIdSegment(sourceId)) throw new Error(`Invalid source ID "${sourceId}"`)
  const normalized = normalizeSourceManifest(value)
  const issue = firstJsonSchemaIssue(sourceManifestSchema, normalized)
  if (issue) throw new TypeError(`Invalid Source '${sourceId}'${issue.instancePath.replaceAll("/", ".")}: ${issue.message}`)
  const manifest = normalized as unknown as SourceManifest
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
  const ids = new Set<string>()
  for (const feed of manifest.feeds) {
    parseQualifiedFeedId(`${sourceId}:${feed.id}`)
    if (ids.has(feed.id)) throw new TypeError(`Duplicate Feed ID '${sourceId}:${feed.id}'`)
    ids.add(feed.id)
  }
  const feeds = Object.fromEntries(manifest.feeds.filter(feed => feedKey === undefined || feed.id === feedKey).map(({ id: key, ...feed }) => {
    const id = `${sourceId}:${key}`
    const config = bind(assignFeedDefaults(feed, manifest.defaults ?? {}))
    const loaderIssue = firstJsonSchemaIssue(resolvedFeedLoaderSchema, config.loader)
    if (loaderIssue) throw new TypeError(`Invalid Feed '${id}'.loader${loaderIssue.instancePath.replaceAll("/", ".")}: ${loaderIssue.message}`)
    return [key, resolveRuntimeFeed(id, config, identity, runtime)]
  }))
  normalizeRequestRules(Object.values(feeds).flatMap(feed => feed.requestRules ?? []))
  return { feeds }
}
