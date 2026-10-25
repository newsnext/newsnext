import type { FeedMetadata, NewsItem } from "@newsnext/sdk/models"

import type { LoaderFetchContext, LoaderRequestOptions } from "@newsnext/sdk/source"
import type { LoaderContext } from "@newsnext/source-engine/types"

import { createFeedFetch } from "../../request/fetch"

function resolveLoaderFetchContext(
  context: LoaderContext,
): LoaderFetchContext {
  return {
    fetch: context.fetch ?? createFeedFetch(context.signal),
    signal: context.signal,
  }
}

export function requestLoaderResponse(
  options: { url: string } & LoaderRequestOptions,
  context: LoaderContext,
): Promise<Response> {
  const fetchContext = resolveLoaderFetchContext(context)
  return options.request
    ? options.request({ ...fetchContext, url: options.url })
    : fetchContext.fetch(options.url, options.fetchOptions)
}

export function isCompleteLoaderFieldGroup(
  group: string,
  value: Record<string, unknown>,
): boolean {
  if (Object.keys(value).length === 0) return false
  if (group === "mark") return value.src !== undefined
  return true
}

export function resolveLoaderGroup(group: string, fields: object, resolve: (field: unknown, key: string) => unknown): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).flatMap(([key, field]) => {
    const value = normalizeLoaderNestedValue(group, resolve(field, key))
    return value === undefined || value === null || value === "" ? [] : [[key, value]]
  }))
}

export function normalizeLoaderNestedValue(group: string, value: unknown): unknown {
  if (value === undefined || value === null || value === "") return undefined
  if (group !== "stats") return value

  const number = Number(value)
  return Number.isFinite(number) ? number : undefined
}

export function sortLoaderItemsByTimestamp(
  items: NewsItem[],
  enabled: boolean | undefined,
): NewsItem[] {
  // WHY: opt-in only; default preserves source order since many feeds are curated, not chronological.
  if (!enabled) return items

  return items.sort((left, right) => {
    const leftTime = left.publishedAt
    const rightTime = right.publishedAt
    // WHY: timeless items sink to the end; treating undefined as 0 would float them to the top.
    if (leftTime === undefined) return rightTime === undefined ? 0 : 1
    if (rightTime === undefined) return -1
    return rightTime - leftTime
  })
}

export function validateSortByTimestamp(value: unknown, location: string): void {
  if (value === undefined) return
  if (typeof value !== "boolean") {
    throw new TypeError(`${location} must be a boolean`)
  }
}

export function normalizeLoaderMetadata(
  values: Record<string, unknown>,
): FeedMetadata | undefined {
  const metadata = Object.fromEntries(
    Object.entries(values).flatMap(([key, value]) => {
      if (value === undefined || value === null || value === "") return []
      if (key === "title") {
        const title = Array.isArray(value)
          ? value.filter(part => typeof part === "string" ? part.trim() : part?.name)
          : [String(value)]
        return title.length ? [[key, title]] : []
      }
      return [[key, key === "info" ? value : String(value)]]
    }),
  ) as FeedMetadata

  return Object.keys(metadata).length > 0 ? metadata : undefined
}

/** Preserve literal display flags without turning them into JSON/HTML extraction rules. */
export function applyInfoVisibility(result: Record<string, unknown>, fields: { info?: Record<string, unknown> }): void {
  if (!result.info || typeof result.info !== "object") return
  for (const [key, entry] of Object.entries(result.info)) {
    const field = fields.info?.[key]
    if (field && typeof field === "object" && "hidden" in field && entry && typeof entry === "object") Object.assign(entry, { hidden: field.hidden })
  }
}
