import type { NewsItem, SourceLoaderResult } from "@newsnext/sdk/models"
import type { SourceAnnotationFormatter, SourceLoaderContext } from "@newsnext/sdk/source"

import type { CompiledText } from "./text"
import { isSourcePresentationMetadataKey, isSourcePresentationType } from "@newsnext/sdk/models"
import { NEWS_ITEM_STAT_KEYS } from "@newsnext/shared/types"
import { htmlToMarkdown } from "./content-markdown"
import {
  reportTemplateError,
} from "./template"
import { defaultAnnotation, normalizeSourceText, renderText, resolveAnnotation } from "./text"

const SOURCE_LOADER_RESULT_MAX_ITEMS = 50
export type NormalizedLoaderOutput = Omit<SourceLoaderResult, "annotations">

export function validateSourceLoaderOutput(value: unknown, baseUrl?: string): NormalizedLoaderOutput {
  const normalized = normalizeSourceLoaderOutput(value, baseUrl)
  assertSourceLoaderOutput(normalized)
  if (normalized.items.length <= SOURCE_LOADER_RESULT_MAX_ITEMS) return normalized
  // WHY: truncate instead of throwing; one oversized feed must not fail the whole load.
  return {
    ...normalized,
    items: normalized.items.slice(0, SOURCE_LOADER_RESULT_MAX_ITEMS),
  }
}

/** Validate shared item data without imposing Source collection limits. */
export function validateNewsItems(value: unknown): NewsItem[] {
  if (!Array.isArray(value)) throwInvalidLoaderResult("expected an items array")
  return value.map((item, index) => {
    const normalized = normalizeNewsItem(item)
    assertNewsItem(normalized, index)
    return normalized
  })
}

export async function renderSourceLoaderResult(
  result: NormalizedLoaderOutput,
  annotation: CompiledText | SourceAnnotationFormatter | undefined,
  context?: SourceLoaderContext,
): Promise<SourceLoaderResult> {
  if (annotation === undefined) return { ...result, annotations: result.items.map(defaultAnnotation) }
  if (typeof annotation === "function" && annotation.formatItems) {
    try {
      const annotations = await annotation.formatItems(result.items, context)
      if (!Array.isArray(annotations) || annotations.length !== result.items.length) {
        throw new TypeError("Invalid Source annotations")
      }
      return { ...result, annotations: annotations.map((text, index) => resolveAnnotation(text, result.items[index])) }
    } catch (error) {
      console.error("Source annotation formatter failed", error)
      return { ...result, annotations: result.items.map(() => "") }
    }
  }

  return {
    ...result,
    annotations: await Promise.all(result.items.map(async (item) => {
      try {
        return typeof annotation === "function"
          ? resolveAnnotation(await annotation(item, context) ?? "", item)
          : renderText(annotation, item)
      } catch (error) {
        // Presentation failures must not discard otherwise valid item data.
        if (typeof annotation === "function") console.error("Source annotation formatter failed", error)
        else reportTemplateError(error)
        return ""
      }
    })),
  }
}

function normalizeSourceLoaderOutput(value: unknown, baseUrl?: string): unknown {
  if (!isRecord(value) || !Array.isArray(value.items)) return value
  return {
    ...value,
    items: value.items.map(item => normalizeCollectedNewsItem(item, baseUrl)),
    ...(isRecord(value.metadata) && value.metadata.title !== undefined
      ? { metadata: { ...value.metadata, title: normalizeSourceText(value.metadata.title) } }
      : {}),
  }
}

// Keep collection conversion separate so final-item consumers do not bundle the HTML pipeline.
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
  const item = withoutEmptyValues(value)

  for (const field of ["author", "stats", "attributes", "content"] as const) {
    const nested = item[field]
    if (!isRecord(nested)) continue
    const normalized = withoutEmptyValues(nested)
    if (field === "content" && Array.isArray(normalized.pictures) && normalized.pictures.length === 0) {
      delete normalized.pictures
    }
    if (field === "author" && normalized.name === undefined) delete item[field]
    else if (Object.keys(normalized).length === 0) delete item[field]
    else item[field] = normalized
  }
  for (const field of ["icon", "mark"] as const) {
    const picture = item[field]
    if (!isRecord(picture)) continue
    const normalized = withoutEmptyValues(picture)
    if (normalized.src === undefined) delete item[field]
    else item[field] = normalized
  }
  return item
}

function withoutEmptyValues(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null && entry !== ""),
  )
}

function assertSourceLoaderOutput(value: unknown): asserts value is NormalizedLoaderOutput {
  if (!isRecord(value) || !Array.isArray(value.items)) {
    throwInvalidLoaderResult("expected an object containing an items array")
  }
  if (value.items.length === 0) {
    // WHY: empty success would render a blank card; surface it as a load error so retry applies.
    throwInvalidLoaderResult("No source items. Refresh to try again.")
  }
  assertOnlyKeys(value, ["items", "metadata"], "source loader output")
  value.items.forEach((item, index) => assertNewsItem(item, index))
  if (value.metadata !== undefined) assertSourceLoaderMetadata(value.metadata)
}

function assertNewsItem(value: unknown, index: number): asserts value is NewsItem {
  const location = `items[${index}]`
  if (!isRecord(value)) throwInvalidLoaderResult(`${location} must be an object`)
  assertOnlyKeys(value, ["title", "url", "publishedAt", "author", "stats", "attributes", "icon", "mark", "content"], location)
  assertNonEmptyString(value.title, `${location}.title`)
  assertNonEmptyString(value.url, `${location}.url`)
  assertOptionalTimestamp(value.publishedAt, `${location}.publishedAt`)
  if (value.author !== undefined) assertAuthor(value.author, `${location}.author`)
  if (value.stats !== undefined) assertStats(value.stats, `${location}.stats`)
  if (value.attributes !== undefined) assertAttributes(value.attributes, `${location}.attributes`)
  if (value.icon !== undefined) assertSemanticPicture(value.icon, `${location}.icon`)
  if (value.mark !== undefined) assertSemanticPicture(value.mark, `${location}.mark`)
  if (value.content !== undefined) assertContent(value.content, `${location}.content`)
}

function assertAuthor(value: unknown, location: string): void {
  if (!isRecord(value)) throwInvalidLoaderResult(`${location} must be an object`)
  assertOnlyKeys(value, ["name", "home"], location)
  assertNonEmptyString(value.name, `${location}.name`)
  assertOptionalString(value.home, `${location}.home`)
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

function assertAttributes(value: unknown, location: string): void {
  if (!isRecord(value)) throwInvalidLoaderResult(`${location} must be an object`)
  if (Object.keys(value).length === 0) throwInvalidLoaderResult(`${location} must not be empty`)
  for (const [key, attribute] of Object.entries(value)) {
    // WHY: reject prototype keys even though JSON input looks safe; assigning them later enables pollution.
    if (!key || ["__proto__", "constructor", "prototype"].includes(key)) {
      throwInvalidLoaderResult(`${location} contains an invalid key`)
    }
    if (!["boolean", "number", "string"].includes(typeof attribute)) {
      throwInvalidLoaderResult(`${location}.${key} must be a boolean, number, or string`)
    }
    if (typeof attribute === "number" && !Number.isFinite(attribute)) {
      throwInvalidLoaderResult(`${location}.${key} must be finite`)
    }
  }
}

function assertContent(value: unknown, location: string): void {
  if (!isRecord(value)) throwInvalidLoaderResult(`${location} must be an object`)
  assertOnlyKeys(value, ["text", "markdown", "pictures"], location)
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
  if (![value.text, value.markdown, value.pictures].some(hasContent)) {
    throwInvalidLoaderResult(`${location} must contain text, markdown, or pictures`)
  }
}

function assertSemanticPicture(value: unknown, location: string): void {
  if (!isRecord(value)) throwInvalidLoaderResult(`${location} must be a picture object`)
  assertOnlyKeys(value, ["src", "kind", "label"], location)
  assertNonEmptyString(value.src, `${location}.src`)
  assertOptionalString(value.kind, `${location}.kind`)
  assertOptionalString(value.label, `${location}.label`)
}

function assertSourceLoaderMetadata(value: unknown): void {
  if (!isRecord(value)) throwInvalidLoaderResult("metadata must be an object")
  for (const [key, metadataValue] of Object.entries(value)) {
    if (!isSourcePresentationMetadataKey(key)) {
      throwInvalidLoaderResult(`metadata.${key} is not supported`)
    }
    if (metadataValue === undefined) continue
    if (key === "title" && Array.isArray(metadataValue)) {
      continue
    }
    if (key === "type") {
      if (!isSourcePresentationType(metadataValue)) {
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
  throw new TypeError(`Invalid source loader result: ${message}`)
}
