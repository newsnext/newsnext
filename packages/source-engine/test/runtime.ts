import type { FeedLoaderResult } from "@newsnext/sdk/models"
import type { SourceRuntime } from "../src/types"
import { callNative } from "../../../scripts/test-feed-host"
import { prepareFeedLoaderHtml } from "../src/loaders/content"
import { requestLoaderResponse } from "../src/loaders/shared"
import { resolveSourceManifest } from "../src/source/manifest"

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
  const callbacks: Record<string, unknown> = {}
  const record = (input: unknown): input is Record<string, unknown> => !!input && typeof input === "object" && !Array.isArray(input)
  const bind = (input: unknown): unknown => {
    if (!record(input) || !record(input.loader)) return input
    const loader = { ...input.loader }
    for (const key of ["load", "request"]) {
      if (typeof loader[key] !== "function") continue
      const name = `callback${Object.keys(callbacks).length}`
      callbacks[name] = loader[key]
      loader[key] = `./test-loaders.js#${name}`
    }
    return { ...input, loader }
  }
  const manifest = record(value)
    ? {
        ...value,
        defaults: bind(value.defaults),
        feeds: record(value.feeds) ? Object.fromEntries(Object.entries(value.feeds).map(([key, feed]) => [key, bind(feed)])) : value.feeds,
      }
    : value
  const resolved = resolveSourceManifest(sourceId, manifest, runtime, async () => callbacks)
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
