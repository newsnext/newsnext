import type { FeedLoaderResult } from "@newsnext/sdk/models"
import type { SourceRuntime } from "../src/types"
import { callNative } from "../../../scripts/test-feed-host"
import { prepareFeedLoaderHtml } from "../src/loaders/content"
import { requestLoaderResponse } from "../src/loaders/shared"
import { resolveSource as resolveDefinition } from "../src/source/resolve"

export const runtime: SourceRuntime = {
  decodeText: (data, encoding) => new TextDecoder(encoding).decode(data),
  htmlToMarkdown: (html, baseUrl) => callNative("htmlToMarkdown", html, baseUrl),
  extractHtml: (html, options) => callNative("extractHtml", html, options),
  async fetchRss(url, context) {
    const response = await requestLoaderResponse({ url }, context)
    let result
    try {
      result = callNative("parseRss", new Uint8Array(await response.arrayBuffer()))
    } catch { /* Match malformed Feed handling in the native fetch path. */ }
    return { result, baseUrl: response.url || url }
  },
}

export function resolveSource(sourceId: string, value: unknown) {
  const resolved = resolveDefinition(sourceId, value, runtime)
  return { feeds: Object.fromEntries(Object.entries(resolved.feeds).map(([key, feed]) => [key, {
    ...feed,
    loader: async (...args: Parameters<typeof feed.loader>): Promise<FeedLoaderResult> => {
      const collected = await feed.loader(...args)
      return callNative("normalizeOutput", collected.result, collected.baseUrl)
    },
  }])) }
}
export const htmlToMarkdown = runtime.htmlToMarkdown
export const stripHtml = (html: string): string => callNative("stripHtml", html)
export const validateFeedLoaderOutput = (value: unknown, baseUrl?: string): FeedLoaderResult => callNative("normalizeOutput", prepareFeedLoaderHtml(value, runtime.htmlToMarkdown, baseUrl), baseUrl)
export function parseRss(data: string | Uint8Array): FeedLoaderResult | undefined {
  try {
    const parsed = callNative("parseRss", data)
    return parsed ? validateFeedLoaderOutput(parsed) : undefined
  } catch {
    return undefined
  }
}
