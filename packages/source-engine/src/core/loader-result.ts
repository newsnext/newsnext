import type { FeedLoaderResult, NewsItem } from "@newsnext/sdk/models"
import { isFeedMetadataKey, isFeedPresentationType } from "@newsnext/sdk/models"
import { NEWS_ITEM_STAT_KEYS } from "@newsnext/shared/types"
import { htmlToMarkdown } from "./content-markdown"

const FEED_LOADER_RESULT_MAX_ITEMS = 50
export function validateFeedLoaderOutput(value: unknown, baseUrl?: string): FeedLoaderResult {
  const normalized = normalizeFeedLoaderOutput(value, baseUrl)
  assertFeedLoaderOutput(normalized)
  if (normalized.items.length <= FEED_LOADER_RESULT_MAX_ITEMS) return normalized
  // WHY: truncate instead of throwing; one oversized feed must not fail the whole load.
  return {
    ...normalized,
    items: normalized.items.slice(0, FEED_LOADER_RESULT_MAX_ITEMS),
  }
}

/** Validate shared item data without imposing Feed metadata limits. */
export function validateNewsItems(value: unknown): NewsItem[] {
  if (!Array.isArray(value)) throwInvalidLoaderResult("expected an items array")
  return value.map((item, index) => {
    const normalized = normalizeNewsItem(item)
    assertNewsItem(normalized, index)
    return normalized
  })
}

function normalizeFeedLoaderOutput(value: unknown, baseUrl?: string): unknown {
  if (!isRecord(value) || !Array.isArray(value.items)) return value
  return {
    ...value,
    items: value.items.map(item => normalizeCollectedNewsItem(item, baseUrl)),
    ...(isRecord(value.metadata) ? { metadata: normalizeInformation(value.metadata) } : {}),
  }
}

// Keep metadata conversion separate so final-item consumers do not bundle the HTML pipeline.
function normalizeCollectedNewsItem(value: unknown, baseUrl?: string): unknown {
  if (!isRecord(value) || !isRecord(value.content)) return normalizeNewsItem(value)
  const content = withoutEmptyValues(value.content)
  const bodies = ["markdown", "text", "html"].filter(key => content[key] !== undefined)
  if (bodies.length > 1) throwInvalidLoaderResult("content must contain only one of markdown, text, or html")
  assertOptionalString(content.html, "content.html")
  if (typeof content.html === "string") {
    content.markdown = htmlToMarkdown(content.html, baseUrl ?? (typeof value.url === "string" ? value.url : undefined))
  }
  delete content.html
  return normalizeNewsItem({ ...value, content })
}

function normalizeNewsItem(value: unknown): unknown {
  if (!isRecord(value)) return value
  const item = normalizeInformation(value)

  for (const field of ["stats", "content"] as const) {
    const nested = item[field]
    if (!isRecord(nested)) continue
    const normalized = withoutEmptyValues(nested)
    if (field === "content" && Array.isArray(normalized.pictures) && normalized.pictures.length === 0) {
      delete normalized.pictures
    }
    if (Object.keys(normalized).length === 0) delete item[field]
    else item[field] = normalized
  }
  for (const field of ["mark"] as const) {
    const picture = item[field]
    if (!isRecord(picture)) continue
    const normalized = withoutEmptyValues(picture)
    if (normalized.src === undefined) delete item[field]
    else item[field] = normalized
  }
  return item
}

function normalizeInformation(value: Record<string, unknown>): Record<string, unknown> {
  const result = withoutEmptyValues(value)
  if (isRecord(result.info)) {
    const normalize = (entry: unknown): unknown => {
      if (Array.isArray(entry)) return entry.map(normalize).filter(entry => entry !== undefined)
      if (!isRecord(entry)) return entry === null || entry === undefined || entry === "" ? undefined : entry
      const fact = withoutEmptyValues(entry)
      if ("value" in entry) {
        if (entry.text === "") fact.text = ""
        return fact.value === undefined ? undefined : fact
      }
      // Optional upstream entities with missing names are omitted as a whole.
      return fact.name === undefined && Object.keys(fact).every(key => ["id", "icon", "url"].includes(key)) ? undefined : fact
    }
    const info = Object.fromEntries(Object.entries(result.info).flatMap(([key, entry]) => {
      const fact = normalize(entry)
      return fact === undefined || (Array.isArray(fact) && !fact.length) ? [] : [[key, fact]]
    }))
    if (Object.keys(info).length) result.info = info
    else delete result.info
  }
  return result
}

function withoutEmptyValues(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null && entry !== ""),
  )
}

function assertFeedLoaderOutput(value: unknown): asserts value is FeedLoaderResult {
  if (!isRecord(value) || !Array.isArray(value.items)) {
    throwInvalidLoaderResult("expected an object containing an items array")
  }
  if (value.items.length === 0) {
    // WHY: empty success would render a blank card; surface it as a load error so retry applies.
    throwInvalidLoaderResult("No Feed items. Refresh to try again.")
  }
  assertOnlyKeys(value, ["items", "metadata"], "Feed loader output")
  value.items.forEach((item, index) => assertNewsItem(item, index))
  if (value.metadata !== undefined) assertFeedLoaderMetadata(value.metadata)
}

function assertNewsItem(value: unknown, index: number): asserts value is NewsItem {
  const location = `items[${index}]`
  if (!isRecord(value)) throwInvalidLoaderResult(`${location} must be an object`)
  assertOnlyKeys(value, ["title", "url", "publishedAt", "info", "stats", "mark", "content"], location)
  assertNonEmptyString(value.title, `${location}.title`)
  assertNonEmptyString(value.url, `${location}.url`)
  assertOptionalTimestamp(value.publishedAt, `${location}.publishedAt`)
  if (value.stats !== undefined) assertStats(value.stats, `${location}.stats`)
  if (value.info !== undefined) assertInfo(value.info, `${location}.info`)
  if (value.mark !== undefined) assertSemanticPicture(value.mark, `${location}.mark`)
  if (value.content !== undefined) assertContent(value.content, `${location}.content`)
}

function assertStats(value: unknown, location: string): void {
  if (!isRecord(value)) throwInvalidLoaderResult(`${location} must be an object`)
  assertOnlyKeys(value, NEWS_ITEM_STAT_KEYS, location)
  if (Object.keys(value).length === 0) throwInvalidLoaderResult(`${location} must not be empty`)
  for (const [key, stat] of Object.entries(value)) {
    if (!Number.isFinite(stat)) throwInvalidLoaderResult(`${location}.${key} must be a finite number`)
    // WHY: only score may go negative (downvotes/deltas); other stats are counts and must stay >= 0.
    if (key !== "score" && (stat as number) < 0) {
      throwInvalidLoaderResult(`${location}.${key} must not be negative`)
    }
  }
}

function assertEntity(value: unknown, location: string): void {
  if (!isRecord(value)) throwInvalidLoaderResult(`${location} must be an entity`)
  assertOnlyKeys(value, ["id", "name", "icon", "url"], location)
  assertNonEmptyString(value.name, `${location}.name`)
  for (const key of ["id", "icon", "url"]) assertOptionalString(value[key], `${location}.${key}`)
}

function assertInfo(value: unknown, location: string): void {
  if (!isRecord(value)) throwInvalidLoaderResult(`${location} must be an object`)
  for (const [key, entry] of Object.entries(value)) {
    const path = `${location}.${key}`
    if (!/^[\w-]+$/.test(key) || ["__proto__", "constructor", "prototype"].includes(key)) throwInvalidLoaderResult(`${location} contains an invalid key`)
    if (Array.isArray(entry)) {
      entry.forEach((entity, index) => assertEntity(entity, `${path}[${index}]`))
    } else if (isRecord(entry)) {
      if ("name" in entry) {
        assertEntity(entry, path)
        continue
      }
      assertOnlyKeys(entry, ["value", "text", "hidden"], path)
      assertScalar(entry.value, `${path}.value`)
      assertOptionalString(entry.text, `${path}.text`)
      if (entry.hidden !== undefined && typeof entry.hidden !== "boolean") throwInvalidLoaderResult(`${path}.hidden must be boolean`)
    } else {
      assertScalar(entry, path)
    }
  }
}

function assertScalar(value: unknown, location: string): void {
  if (!["boolean", "number", "string"].includes(typeof value) || (typeof value === "number" && !Number.isFinite(value))) throwInvalidLoaderResult(`${location} must be a finite scalar`)
}

function assertContent(value: unknown, location: string): void {
  if (!isRecord(value)) throwInvalidLoaderResult(`${location} must be an object`)
  assertOnlyKeys(value, ["text", "markdown", "pictures", "thumbnail"], location)
  assertOptionalString(value.thumbnail, `${location}.thumbnail`)
  assertOptionalString(value.text, `${location}.text`)
  if (hasContent(value.text) && hasContent(value.markdown)) {
    throwInvalidLoaderResult(`${location} cannot contain both text and markdown`)
  }
  assertOptionalString(value.markdown, `${location}.markdown`)
  if (value.pictures !== undefined) {
    const pictures = Array.isArray(value.pictures) ? value.pictures : [value.pictures]
    if (pictures.length === 0) throwInvalidLoaderResult(`${location}.pictures must not be empty`)
    pictures.forEach((picture, index) => {
      assertNonEmptyString(picture, `${location}.pictures[${index}]`)
    })
  }
  if (![value.text, value.markdown, value.pictures, value.thumbnail].some(hasContent)) {
    throwInvalidLoaderResult(`${location} must contain text, markdown, or pictures`)
  }
}

function assertSemanticPicture(value: unknown, location: string): void {
  if (!isRecord(value)) throwInvalidLoaderResult(`${location} must be a picture object`)
  assertOnlyKeys(value, ["src", "label"], location)
  assertNonEmptyString(value.src, `${location}.src`)
  assertOptionalString(value.label, `${location}.label`)
}

function assertFeedLoaderMetadata(value: unknown): void {
  if (!isRecord(value)) throwInvalidLoaderResult("metadata must be an object")
  for (const [key, metadataValue] of Object.entries(value)) {
    if (!isFeedMetadataKey(key)) {
      throwInvalidLoaderResult(`metadata.${key} is not supported`)
    }
    if (metadataValue === undefined) continue
    if (key === "info") {
      assertInfo(metadataValue, "metadata.info")
      continue
    }
    if (key === "type") {
      if (!isFeedPresentationType(metadataValue)) {
        throwInvalidLoaderResult("metadata.type must be \"list\" or \"ranking\"")
      }
      continue
    }
    assertNonEmptyString(metadataValue, `metadata.${key}`)
  }
}

function assertOnlyKeys(value: Record<string, unknown>, keys: readonly string[], location: string): void {
  const allowed = new Set(keys)
  const invalidKey = Object.keys(value).find(key => !allowed.has(key))
  if (invalidKey) throwInvalidLoaderResult(`${location}.${invalidKey} is not supported`)
}

function assertOptionalTimestamp(value: unknown, location: string): void {
  if (value !== undefined && !Number.isFinite(value)) {
    throwInvalidLoaderResult(`${location} must be a finite number`)
  }
}

function assertNonEmptyString(value: unknown, location: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throwInvalidLoaderResult(`${location} must be a non-empty string`)
  }
}

function assertOptionalString(value: unknown, location: string): void {
  if (value !== undefined && typeof value !== "string") {
    throwInvalidLoaderResult(`${location} must be a string`)
  }
}

function hasContent(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ""
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function throwInvalidLoaderResult(message: string): never {
  throw new TypeError(`Invalid Feed loader result: ${message}`)
}
