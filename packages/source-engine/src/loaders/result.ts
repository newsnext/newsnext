import type { NewsItem } from "@newsnext/sdk/models"
import { checkNewsItem } from "@newsnext/sdk/schemas"
import { normalizeInformation, withoutEmptyValues } from "../information"

/** Validate shared item data without imposing Feed metadata limits. */
export function validateNewsItems(value: unknown): NewsItem[] {
  if (!Array.isArray(value)) throwInvalidLoaderResult("expected an items array")
  return value.map(validateNewsItem)
}

export function validateNewsItem(item: unknown, index = 0): NewsItem {
  const normalized = normalizeNewsItem(item)
  if (!checkNewsItem(normalized)) throwInvalidLoaderResult(newsItemError(index, normalized))
  return normalized
}

function normalizeNewsItem(value: unknown): unknown {
  if (!isRecord(value)) return value
  const item = normalizeInformation(value)

  for (const field of ["stats", "content", "mark"] as const) {
    const nested = item[field]
    if (!isRecord(nested)) continue
    const normalized = withoutEmptyValues(nested)
    if (field === "content" && Array.isArray(normalized.pictures) && normalized.pictures.length === 0) {
      delete normalized.pictures
    }
    if (!Object.keys(normalized).length || (field === "mark" && normalized.src === undefined)) delete item[field]
    else item[field] = normalized
  }
  return item
}

// Prefer the failing field inside an entity or formatted value over an
// enclosing union's generic type error.
function newsItemError(index: number, item: unknown): string {
  const issues = checkNewsItem.errors ?? []
  let best = issues[0]
  for (const issue of issues) {
    if (!best || issue.instancePath.split("/").length > best.instancePath.split("/").length
      || (issue.instancePath === best.instancePath && issue.keyword === "additionalProperties")) best = issue
  }
  const location = `items[${index}]`
  if (!best) return `${location} is invalid`
  let path = location
  let value = item
  for (const key of best.instancePath.split("/").slice(1)) {
    path += Array.isArray(value) ? `[${key}]` : `.${key}`
    value = Array.isArray(value) ? value[Number(key)] : isRecord(value) ? value[key] : undefined
  }
  if (best.instancePath === "/info" && best.keyword !== "type") return `${path} contains an invalid key`
  if (best.instancePath === "/content/pictures") return `${path}[0] must be a non-empty string`
  if (best.keyword === "not" && best.instancePath === "/content") {
    return isRecord(value) ? `${path} cannot contain both text and markdown` : `${path} must be an object`
  }
  if (best.keyword === "additionalProperties") return `${path}.${best.params.additionalProperty} is not supported`
  if (best.keyword === "required") return `${path}.${best.params.missingProperty} is required`
  if (best.instancePath.startsWith("/info/") && best.instancePath.endsWith("/value")) return `${path} must be a finite scalar`
  if (best.keyword === "pattern") return `${path} must be a non-empty string`
  return `${path} ${best.message ?? "is invalid"}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function throwInvalidLoaderResult(message: string): never {
  throw new TypeError(`Invalid Feed loader result: ${message}`)
}
