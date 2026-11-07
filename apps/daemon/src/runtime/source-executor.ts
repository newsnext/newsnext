import type { FeedLoaderOutput } from "@newsnext/sdk/models"
import type { SourceRuntime } from "@newsnext/source-engine/types"
import { createFetch, createFetchAdapter } from "@newsnext/sdk/fetch"
import { toFeedDescriptor } from "@newsnext/source-engine/request"
import { resolveSource } from "@newsnext/source-engine/source"
import { call, decodeText } from "./host-bridge"

const browserFetch = createFetchAdapter((request, signal) => call("source.fetch", request, { signal }))
const runtime: SourceRuntime = {
  decodeText,
  async fetchRss(url, context) {
    let result: FeedLoaderOutput | undefined
    const fetch = createFetch({
      signal: context.signal,
      fetch: createFetchAdapter(async (request, signal) => {
        const response = await call("source.fetchRss", request, { signal })
        result = response.feed ?? undefined
        return response
      }),
    })
    const response = await fetch(url)
    return { result, baseUrl: response.url || url }
  },
}

async function definition(input: { sourceId: string, entry?: string, source?: unknown }, feedKey?: string) {
  return resolveSource(input.sourceId, input.entry ? (await import(input.entry)).default : input.source, runtime, feedKey)
}
export async function catalog(input: Parameters<typeof definition>[0]) {
  const source = await definition(input)
  return Object.entries(source.feeds).map(([key, feed]) => toFeedDescriptor(`${input.sourceId}:${key}`, feed))
}
export async function load(input: Parameters<typeof definition>[0] & { feedKey: string, params?: Record<string, unknown>, secrets?: Record<string, string> }) {
  const source = await definition(input, input.feedKey)
  const feed = source.feeds[input.feedKey]
  if (!feed) throw new Error("Feed not found")
  const params = input.params ?? {}
  const signal = new AbortController().signal
  const fetch = createFetch({ signal, fetch: browserFetch })
  const collected = await feed.loader(params, { fetch, signal, secrets: input.secrets ?? {}, updateSecrets: updates => call("source.secrets", updates) })
  const fetchedAt = Date.now()
  return { params, ...collected, fetchedAt, loadedAt: fetchedAt, fetchProtected: false }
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
