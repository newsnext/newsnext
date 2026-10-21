import type { NewsItem, SourcePresentationMetadata } from "@newsnext/sdk/models"

import type { LoaderFetchContext, LoaderRequestOptions } from "@newsnext/sdk/source"
import type { LoaderContext } from "@newsnext/source-engine/types"

import { createSourceFetch } from "../../request/fetch"

function resolveLoaderFetchContext(
  context: LoaderContext,
): LoaderFetchContext {
  return {
    fetch: context.fetch ?? createSourceFetch(context.signal),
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
  if (group === "author") return value.name !== undefined
  if (group === "icon" || group === "mark") return value.src !== undefined
  return true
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
): SourcePresentationMetadata | undefined {
  const metadata = Object.fromEntries(
    Object.entries(values).flatMap(([key, value]) => (
      value === undefined || value === null || value === ""
        ? []
        : [[key, key === "title" && Array.isArray(value) ? value : String(value)]]
    )),
  ) as SourcePresentationMetadata

  return Object.keys(metadata).length > 0 ? metadata : undefined
}
