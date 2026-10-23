import type { SourceIdentity } from "@newsnext/sdk/models"
import type { FeedConfig, SourceConfig } from "@newsnext/sdk/source"
import type { SourceDefinition } from "@newsnext/source-engine/types"
import { firstJsonSchemaIssue, sourceSchema } from "@newsnext/sdk/schemas"
import { assignFeedDefaults, mergeFeedVars, resolveRuntimeFeed } from "../core/resolver"
import { validateSourceDefinition } from "./definition"
import { isRecord, isStructuredLoaderType, isValidIdSegment, parseQualifiedFeedId } from "./validation"

/** Validate original definitions and resolve JSON and module Sources through the same engine. */
export function resolveSource(sourceId: string, value: unknown): SourceDefinition {
  if (!isValidIdSegment(sourceId)) throw new Error(`Invalid source ID "${sourceId}"`)
  validateSourceDefinition(value)
  const issue = firstJsonSchemaIssue(sourceSchema, value)
  if (issue) {
    throw new TypeError(`Invalid Source '${sourceId}'${issue.instancePath.replaceAll("/", ".")}: ${issue.message}`)
  }
  const source = value as SourceConfig
  const sourceIdentity: SourceIdentity = {
    title: source.title,
    category: source.category,
    icon: source.icon,
    color: source.color,
  }
  const feeds = Object.fromEntries(Object.entries(source.feeds).map(([key, feed]) => {
    const id = `${sourceId}:${key}`
    parseQualifiedFeedId(id)
    const config = assignFeedDefaults(feed, source.defaults ?? {})
    const loader = config.loader
    if (
      !isRecord(loader)
      || (loader.type === "custom"
        ? typeof loader.load !== "function"
        : !isStructuredLoaderType(loader.type) || !("url" in loader) || typeof loader.url !== "string" || loader.url.length === 0)
    ) {
      throw new Error(`Feed "${id}" is missing a valid loader`)
    }
    return [key, resolveRuntimeFeed(id, {
      ...config,
      vars: mergeFeedVars(source.defaults?.vars, feed.vars),
    } as FeedConfig, sourceIdentity)]
  }))
  return { feeds }
}
