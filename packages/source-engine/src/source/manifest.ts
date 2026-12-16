import type { SourceIdentity } from "@newsnext/sdk/models"
import type { FeedConfig, SourceManifestFeedConfig } from "@newsnext/sdk/source"
import type { SourceRuntime } from "@newsnext/source-engine/types"
import type { FeedRequestCandidate } from "../feed/resolver"
import { firstFeedConfigIssue, firstJsonSchemaIssue, widgetManifestSchema } from "@newsnext/sdk/schemas"
import { resolveRuntimeFeed } from "../feed/resolver"
import { resolveSourceUrl } from "../source-url"
import { parseSourceManifest } from "./definition"
import { traceFeedConfig } from "./inspection"
import { expandFeedConfig } from "./snippets"

interface SourceResolutionOptions {
  importModule?: (module: string) => Promise<Record<string, unknown>>
  feedKey?: string
  inspectRequest?: (request: FeedRequestCandidate) => void
}

function formatFeedPath(path: string): string {
  return path.split("/").slice(1).map((part) => {
    const name = part.replaceAll("~1", "/").replaceAll("~0", "~")
    return /^[\w-]+$/.test(name) ? `.${name}` : `[${JSON.stringify(name)}]`
  }).join("")
}

/** Catalog resolution validates references without evaluating author modules. */
export function resolveSourceManifest(sourceId: string, value: unknown, runtime: SourceRuntime, options: SourceResolutionOptions = {}) {
  const { importModule, feedKey, inspectRequest } = options
  const manifest = parseSourceManifest(sourceId, value)
  const { baseUrl, snippets = {} } = manifest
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
    // The expanded configuration passed schema validation before binding references.
    return { ...config, loader } as FeedConfig
  }
  const identity: SourceIdentity = {
    ...(baseUrl === undefined ? {} : { baseUrl }),
    title: manifest.title,
    category: manifest.category,
    icon: manifest.icon ? resolveSourceUrl(manifest.icon, baseUrl) : manifest.icon,
    color: manifest.color,
  }
  const feeds = Object.fromEntries(manifest.feeds.filter(feed => feedKey === undefined || feed.id === feedKey).map(({ id: key, ...feed }) => {
    const id = `${sourceId}:${key}`
    const expanded = expandFeedConfig(feed, snippets)
    const issue = runtime.widgetOutput === "fields"
      ? firstJsonSchemaIssue(widgetManifestSchema, { title: manifest.title, ...expanded })
      : firstFeedConfigIssue(expanded)
    if (issue) {
      const { origins, omitted } = traceFeedConfig(feed, snippets)
      const path = issue.instancePath
      const index = manifest.feeds.findIndex(feed => feed.id === key)
      const authoredFeed = `feeds[${index}]`
      const wasOmitted = omitted.some(removed => path === removed || path.startsWith(`${removed}/`))
      const matchingOrigins = new Set(Object.entries(origins)
        .filter(([pointer]) => path === pointer || path.startsWith(`${pointer}/`) || pointer.startsWith(`${path}/`))
        .map(([, origin]) => origin))
      const origin = matchingOrigins.size === 1 ? matchingOrigins.values().next().value : undefined
      const location = wasOmitted ? `${authoredFeed}.omit` : `${origin && origin !== "feed" ? origin : authoredFeed}${formatFeedPath(path)}`
      throw new TypeError(`Invalid Feed '${id}' at ${location}: ${issue.message}`)
    }
    return [key, resolveRuntimeFeed(id, bind(expanded), identity, runtime, inspectRequest)]
  }))
  return { feeds }
}
