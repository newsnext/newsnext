import type { FeedLoaderOutput, FeedRequestRule, FeedSecrets } from "@newsnext/sdk/models"
import type { SourceRuntime } from "@newsnext/source-engine/types"
import { browserFetch, createFetch } from "@newsnext/sdk/fetch"
import { callHost } from "@newsnext/sdk/internal/host"
import { normalizeRequestRules } from "@newsnext/source-engine/feed/request-rules"
import { toFeedDescriptor } from "@newsnext/source-engine/request"
import { inspectSourceFeed, resolveSourceManifest } from "@newsnext/source-engine/source"

declare const __newsnextProcessing: Pick<SourceRuntime, "decodeText" | "extractHtml" | "htmlToMarkdown">

const runtime: SourceRuntime = {
  decodeText: (data, encoding) => __newsnextProcessing.decodeText(data, encoding),
  extractHtml: (html, options) => __newsnextProcessing.extractHtml(html, options),
  htmlToMarkdown: (html, baseUrl) => __newsnextProcessing.htmlToMarkdown(html, baseUrl),
  async fetchRss(url, context) {
    const fetch = context.fetch.extend({ headers: { "x-newsnext-format": "rss" } })
    const response = await fetch(url)
    return response.status === 204 || response.status === 205
      ? null
      : await response.json() as FeedLoaderOutput | null
  },
}

export function rules(input: { rules: FeedRequestRule[] }) {
  normalizeRequestRules(input.rules)
  return null
}

async function definition(input: { sourceId: string, source: unknown, modules?: Record<string, string> }, feedKey?: string) {
  return resolveSourceManifest(input.sourceId, input.source, runtime, feedKey === undefined
    ? undefined
    : async (module) => {
      const path = input.modules?.[module]
      if (!path) throw new Error(`Unresolved Source module '${module}'`)
      return import(path)
    }, feedKey)
}
export function inspect(input: { sourceId: string, source: unknown, feedKey: string }) {
  return inspectSourceFeed(input.sourceId, input.source, input.feedKey)
}
export async function catalog(input: Parameters<typeof definition>[0]) {
  const source = await definition(input)
  return Object.entries(source.feeds).map(([key, feed]) => ({
    descriptor: toFeedDescriptor(`${input.sourceId}:${key}`, feed),
    browserIndependent: source.browserIndependentFeeds.has(key),
  }))
}
export async function load(input: Parameters<typeof definition>[0] & { feedKey: string, params?: Record<string, unknown>, secrets?: Record<string, string> }) {
  const source = await definition(input, input.feedKey)
  const feed = source.feeds[input.feedKey]
  if (!feed) throw new Error("Feed not found")
  const params = input.params ?? {}
  const signal = new AbortController().signal
  const fetch = createFetch({ signal, fetch: browserFetch })
  const updates: Record<string, string> = Object.create(null)
  const values = new Set<string>()
  const secrets = new Proxy(Object.assign(Object.create(null) as FeedSecrets, input.secrets), {
    // Ordinary assignment and Object.assign both enter defineProperty. Keep every
    // written value for error redaction, including values overwritten later.
    defineProperty(target, key, descriptor) {
      if (typeof key !== "string" || "get" in descriptor || "set" in descriptor
        || ("value" in descriptor && descriptor.value !== undefined && typeof descriptor.value !== "string")) {
        throw new TypeError("Secret values must be strings or undefined")
      }
      if (!Reflect.defineProperty(target, key, descriptor)) return false
      if ("value" in descriptor) {
        updates[key] = descriptor.value ?? ""
        if (typeof descriptor.value === "string") values.add(descriptor.value)
      }
      return true
    },
    deleteProperty(target, key) {
      if (!Reflect.deleteProperty(target, key)) return false
      if (typeof key === "string") updates[key] = ""
      return true
    },
  })
  let result: Awaited<ReturnType<typeof feed.loader>>
  try {
    result = await feed.loader(params, {
      fetch,
      signal,
      get secrets() {
        return secrets
      },
    })
  } finally {
    // A refreshed login remains useful even if a later request fails. Await the
    // browser acknowledgement before the execution result or error can escape.
    if (Object.keys(updates).length) await callHost("source.secrets", { updates, values: [...values] })
  }
  const fetchedAt = Date.now()
  return { params, result, fetchedAt, loadedAt: fetchedAt, fetchProtected: false }
}
export async function radar(input: { feeds: any[], context: any, inspect?: boolean }) {
  const { createRadarMatcher } = await import("@newsnext/application/radar/matcher")
  const matcher = createRadarMatcher(input.feeds)
  if (input.inspect) return { pageQueries: matcher.getPageQueries(input.context), pageParams: matcher.getPageParams(input.context), count: matcher.getSuggestions(input.context).length }
  return matcher.getSuggestions(input.context).flatMap((suggestion) => {
    const feed = input.feeds.find(feed => feed.id === suggestion.feedId)
    return feed ? [{ ...suggestion, feed }] : []
  })
}
