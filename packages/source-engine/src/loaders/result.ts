import type { NewsItem } from "@newsnext/sdk/models"
import { NEWS_ITEM_STAT_KEYS } from "@newsnext/sdk/models"
import { normalizeInformation, withoutEmptyValues } from "../feed/information"

/** Validate shared item data without imposing Feed metadata limits. */
export function validateNewsItems(value: unknown): NewsItem[] {
  if (!Array.isArray(value)) throwInvalidLoaderResult("expected an items array")
  return value.map((item, index) => {
    const normalized = normalizeNewsItem(item)
    assertNewsItem(normalized, index)
    return normalized
  })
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

function assertNewsItem(value: unknown, index: number): asserts value is NewsItem {
  const location = `items[${index}]`
  if (!isRecord(value)) throwInvalidLoaderResult(`${location} must be an object`)
  assertOnlyKeys(value, ["id", "title", "url", "publishedAt", "info", "stats", "mark", "content"], location)
  if (value.id !== undefined) assertNonEmptyString(value.id, `${location}.id`)
  assertTitle(value.title, `${location}.title`)
  assertNonEmptyString(value.url, `${location}.url`)
  assertOptionalTimestamp(value.publishedAt, `${location}.publishedAt`)
  if (value.stats !== undefined) assertStats(value.stats, `${location}.stats`)
  if (value.info !== undefined) assertInfo(value.info, `${location}.info`)
  if (value.mark !== undefined) assertSemanticPicture(value.mark, `${location}.mark`)
  if (value.content !== undefined) assertContent(value.content, `${location}.content`)
}

function assertTitle(value: unknown, location: string): void {
  if (!Array.isArray(value) || value.length === 0) throwInvalidLoaderResult(`${location} must be a non-empty title array`)
  value.forEach((part, index) => {
    if (typeof part === "string") assertNonEmptyString(part, `${location}[${index}]`)
    else assertEntity(part, `${location}[${index}]`)
  })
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
