import type { FeedLoaderResult } from "@newsnext/sdk/models"
import type { SourceRuntime } from "../src/types"
import { spawnSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { inject } from "vitest"
import { prepareFeedLoaderHtml } from "../src/loaders/content"
import { requestLoaderResponse } from "../src/loaders/shared"
import { resolveSource as resolveDefinition } from "../src/source/resolve"
import "../../../scripts/test-feed-context"

function callNative(method: "parseRss" | "normalizeOutput", ...args: unknown[]): any {
  const token = `${randomUUID()}:`
  const encode = (value: any): any => {
    if (value === undefined) return `${token}undefined`
    if (typeof value === "number" && !Number.isFinite(value)) return token + String(value)
    if (typeof value === "function") return `${token}function`
    if (value instanceof Uint8Array) return Array.from(value)
    if (Array.isArray(value)) return value.map(encode)
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, encode(child)]))
    return value
  }
  const input = JSON.stringify({ method, token, args: encode(args) })
  const result = spawnSync(inject("feedHost"), ["-test.run=^TestFeedRuntimeBridge$"], {
    cwd: fileURLToPath(new URL("../../../apps/daemon/internal/server", import.meta.url)),
    env: { ...process.env, NEWSNEXT_FEED_TEST_BRIDGE: "1" },
    input,
    encoding: "utf8",
    timeout: 10_000,
    maxBuffer: 32 * 1024 * 1024,
  })
  const line = result.stdout?.split("\n").find(line => line.startsWith("newsnext-feed:"))
  if (result.error || result.status !== 0 || !line) throw new Error(`Go Feed bridge failed: ${result.error ?? result.stderr ?? result.stdout}`)
  const response = JSON.parse(line.slice("newsnext-feed:".length))
  if (response.error) throw new TypeError(response.error)
  const decode = (value: any): any => {
    if (typeof value === "string" && value.startsWith(token)) {
      const name = value.slice(token.length)
      if (name === "undefined") return undefined
      if (name === "NaN") return NaN
      if (name === "Infinity") return Infinity
      if (name === "-Infinity") return -Infinity
    }
    if (Array.isArray(value)) return value.map(decode)
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, decode(child)]))
    return value
  }
  return decode(response.result)
}

export const runtime: SourceRuntime = {
  decodeText: (data, encoding) => new TextDecoder(encoding).decode(data),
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
export const validateFeedLoaderOutput = (value: unknown, baseUrl?: string): FeedLoaderResult => callNative("normalizeOutput", prepareFeedLoaderHtml(value, baseUrl), baseUrl)
export function parseRss(data: string | Uint8Array): FeedLoaderResult | undefined {
  try {
    const parsed = callNative("parseRss", data)
    return parsed ? validateFeedLoaderOutput(parsed) : undefined
  } catch {
    return undefined
  }
}
