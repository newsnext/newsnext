import type { SourceIdentity } from "@newsnext/sdk/models"
import type { FeedConfig, SourceConfig } from "@newsnext/sdk/source"
import type { SourceDefinition, SourceRuntime } from "@newsnext/source-engine/types"
import { firstJsonSchemaIssue, resolvedFeedLoaderSchema, sourceSchema } from "@newsnext/sdk/schemas"
import { normalizeRequestRules } from "../feed/request-rules"
import { assignFeedDefaults, resolveRuntimeFeed } from "../feed/resolver"
import { validateSourceDefinition } from "./definition"
import { isValidIdSegment, parseQualifiedFeedId } from "./validation"

/** Validate original definitions and resolve JSON and module Sources through the same engine. */
export function resolveSource(sourceId: string, value: unknown, runtime: SourceRuntime, feedKey?: string): SourceDefinition {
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
  const feeds = Object.fromEntries(Object.entries(source.feeds).filter(([key]) => feedKey === undefined || key === feedKey).map(([key, feed]) => {
    const id = `${sourceId}:${key}`
    parseQualifiedFeedId(id)
    const config = assignFeedDefaults(feed, source.defaults ?? {})
    const loaderIssue = firstJsonSchemaIssue(resolvedFeedLoaderSchema, config.loader)
    if (loaderIssue) {
      throw new TypeError(`Invalid Feed '${id}'.loader${loaderIssue.instancePath.replaceAll("/", ".")}: ${loaderIssue.message}`)
    }
    return [key, resolveRuntimeFeed(id, config as FeedConfig, sourceIdentity, runtime)]
  }))
  normalizeRequestRules(Object.values(feeds).flatMap(feed => feed.requestRules ?? []))
  return { feeds }
}
