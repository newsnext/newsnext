import { createLiveCardSummary } from "@newsnext/application/feed/live-cards"
import { toFeedLoadResult } from "@newsnext/application/feed/load-result"
import { createFetch, createFetchAdapter } from "@newsnext/sdk/fetch"
import { resolveFeedMetadata } from "@newsnext/source-engine/core"
import { normalizeFeedParams, toFeedDescriptor } from "@newsnext/source-engine/request"
import { resolveSource } from "@newsnext/source-engine/source"
import { call } from "./host"

const browserFetch = createFetchAdapter((request, signal) => call("source.fetch", request, { signal }))

async function definition(input: { sourceId: string, entry?: string, source?: unknown }) {
  return resolveSource(input.sourceId, input.entry ? (await import(input.entry)).default : input.source)
}
export async function catalog(input: Parameters<typeof definition>[0]) {
  const source = await definition(input)
  return Object.entries(source.feeds).map(([key, feed]) => toFeedDescriptor(`${input.sourceId}:${key}`, feed))
}
export async function normalize(input: { feed: Parameters<typeof normalizeFeedParams>[0], params: Record<string, unknown> }) {
  return normalizeFeedParams(input.feed, input.params)
}
const stable = (value: any): string => JSON.stringify(value, (_key, value) => value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value)

export function summaries(inputs: any[]) {
  return inputs.map(({ card, definition, snapshot, checkedAt }) => {
    if (snapshot) {
      const feed = definition ?? snapshot.result.feed
      try {
        if (snapshot.result.feed.id !== card.feedId || (definition && definition.version !== snapshot.result.feed.version)
          || stable(normalizeFeedParams(feed, card.patch.params ?? {})) !== stable(snapshot.params)) {
          snapshot = null
        }
      } catch {
        snapshot = null
      }
    }
    return createLiveCardSummary(card, { definition: definition ?? null, snapshot, checkedAt })
  })
}
export async function load(input: Parameters<typeof definition>[0] & { feedKey: string, params?: Record<string, unknown>, secrets?: Record<string, string> }) {
  const source = await definition(input)
  const feed = source.feeds[input.feedKey]
  if (!feed) throw new Error("Feed not found")
  const feedId = `${input.sourceId}:${input.feedKey}`
  const params = normalizeFeedParams(feed, input.params ?? {})
  const signal = new AbortController().signal
  const fetch = createFetch({ signal, fetch: browserFetch })
  const result = await feed.loader(params, { fetch, signal, secrets: input.secrets ?? {}, updateSecrets: updates => call("source.secrets", updates) })
  const fetchedAt = Date.now()
  return { params, result: toFeedLoadResult(feed, feedId, { ...result, metadata: { ...resolveFeedMetadata(feed, params), ...result.metadata } }, params), fetchedAt, loadedAt: fetchedAt, fetchProtected: false }
}
export async function radar(input: { feeds: any[], context: any, inspect?: boolean }) {
  const { createRadarMatcher } = await import("@newsnext/application/radar/matcher")
  const matcher = createRadarMatcher(input.feeds)
  if (input.inspect) return { pageQueries: matcher.getPageQueries(input.context), pageParams: matcher.getPageParams(input.context) }
  return matcher.getSuggestions(input.context).flatMap((suggestion) => {
    const feed = input.feeds.find(feed => feed.id === suggestion.feedId)
    return feed ? [{ ...suggestion, feed }] : []
  })
}
