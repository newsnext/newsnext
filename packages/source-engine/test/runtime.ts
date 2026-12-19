import type { FeedLoaderResult } from "@newsnext/sdk/models"
import type { SourceRuntime } from "./types"
import { onTestFinished, vi } from "bun:test"
import { callNative } from "../../../scripts/test-feed-host"
import { resolveSourceManifest } from "./manifest"

export async function unexpectedExec(): Promise<never> {
  throw new Error("Unexpected command execution")
}

export const runtime: SourceRuntime = {
  htmlToMarkdown: (html, baseUrl) => callNative("htmlToMarkdown", html, baseUrl),
  extractHtml: (html, options) => callNative("extractHtml", html, options),
  commandResponse: unexpectedExec,
}

export function resolveSource(sourceId: string, value: unknown) {
  const resolved = resolveSourceManifest(sourceId, value, runtime, { inlineCallbacks: true })
  return { feeds: Object.fromEntries(Object.entries(resolved.feeds).map(([key, feed]) => [key, {
    ...feed,
    loader: async (...args: Parameters<typeof feed.loader>): Promise<FeedLoaderResult> => {
      return callNative("normalizeOutput", await feed.loader(...args))
    },
  }])) }
}
export const htmlToMarkdown = runtime.htmlToMarkdown
export const stripHtml = (html: string): string => callNative("stripHtml", html)

export function stubScriptProcessing() {
  vi.stubGlobal("__newsnextProcessing", { stripHtml })
  onTestFinished(() => vi.unstubAllGlobals())
}
export const validateFeedLoaderOutput = (value: unknown): FeedLoaderResult => callNative("normalizeOutput", value)
export function parseRss(data: string | Uint8Array): FeedLoaderResult | undefined {
  try {
    const parsed = callNative("parseRss", data)
    return parsed ? validateFeedLoaderOutput(parsed) : undefined
  } catch {
    return undefined
  }
}
