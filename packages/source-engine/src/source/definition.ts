import type { SourceManifest } from "@newsnext/sdk/source"
import { firstJsonSchemaIssue, sourceManifestSchema } from "@newsnext/sdk/schemas"
import { FEED_LIMITS } from "../limits"
import { parseSourceBaseUrl } from "../source-url"
import { isValidIdSegment, parseQualifiedFeedId } from "./validation"

type SourceValue = null | boolean | number | string | SourceValue[] | { [key: string]: SourceValue }

/** Check static definitions before schema validation, including cycles and budgets. */
function normalizeSourceManifest(value: unknown): SourceValue {
  const ancestors = new Set<object>()
  function visit(input: unknown, path: string[]): SourceValue {
    if (path.length > 32) throw new TypeError("Source nesting exceeds 32 levels")
    if (input === null || typeof input === "string" || typeof input === "boolean") return input
    if (typeof input === "number" && Number.isFinite(input)) return input
    if (!input || typeof input !== "object" || ancestors.has(input)) throw new TypeError(`Non-serializable Feed value at ${path.join(".")}`)
    ancestors.add(input)
    try {
      if (Array.isArray(input)) return input.map((item, index) => visit(item, [...path, String(index)]))
      if (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null) {
        throw new TypeError(`Non-serializable Feed object at ${path.join(".")}`)
      }
      return Object.fromEntries(Object.entries(input).filter(([, child]) => child !== undefined).map(([key, child]) => {
        if (["__proto__", "constructor", "prototype"].includes(key)) throw new TypeError(`Reserved Feed key: ${key}`)
        return [key, visit(child, [...path, key])]
      }))
    } finally {
      ancestors.delete(input)
    }
  }
  const source = visit(value, [])
  if (!source || Array.isArray(source) || typeof source !== "object" || !Array.isArray(source.feeds)) {
    throw new TypeError("Source must define feeds")
  }
  const count = source.feeds.length
  if (!count || count > FEED_LIMITS.maxFeeds) throw new TypeError("Invalid Source feed count")
  if (new TextEncoder().encode(JSON.stringify(source)).length > FEED_LIMITS.maxBytes) throw new TypeError("Source exceeds 2 MiB")
  return source
}

/** Validate the static authoring contract without executing Source modules. */
export function parseSourceManifest(sourceId: string, value: unknown): SourceManifest {
  if (!isValidIdSegment(sourceId)) throw new Error(`Invalid source ID "${sourceId}"`)
  const normalized = normalizeSourceManifest(value)
  const issue = firstJsonSchemaIssue(sourceManifestSchema, normalized)
  if (issue) throw new TypeError(`Invalid Source '${sourceId}'${issue.instancePath.replaceAll("/", ".")}: ${issue.message}`)
  const manifest = normalized as unknown as SourceManifest
  if (manifest.baseUrl !== undefined) manifest.baseUrl = parseSourceBaseUrl(manifest.baseUrl, `${sourceId}.baseUrl`)
  const ids = new Set<string>()
  const snippets = manifest.snippets ?? {}
  for (const feed of manifest.feeds) {
    parseQualifiedFeedId(`${sourceId}:${feed.id}`)
    if (ids.has(feed.id)) throw new TypeError(`Duplicate Feed ID '${sourceId}:${feed.id}'`)
    ids.add(feed.id)
    for (const name of feed.use ?? []) {
      if (!Object.hasOwn(snippets, name)) throw new TypeError(`Invalid Feed '${sourceId}:${feed.id}'.use: unknown snippet '${name}'`)
    }
  }
  return manifest
}
