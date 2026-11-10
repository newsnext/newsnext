import type { LiveCard, LiveCardReadResult, LiveCardSummary } from "@newsnext/sdk/models"
import type { QueryClient, QueryKey } from "@tanstack/solid-query"
import { CancelledError, hashKey, queryOptions, replaceEqualDeep } from "@tanstack/solid-query"
import { isEqual } from "es-toolkit"
import { actions } from "@/lib/actions"
import { matchesLiveCardResult } from "./live-card-results"

const LIVE_CARD_SUMMARIES_QUERY_KEY = ["live-card-summaries"] as const
function request(card: LiveCard) {
  return {
    cardId: card.cardId,
    feedId: card.feedId,
    params: card.patch.params,
    initialMetadata: card.initialMetadata,
  }
}
type SummaryRequest = ReturnType<typeof request>
export function mergeLiveCardSummary(current: LiveCardSummary, incoming: LiveCardSummary): LiveCardSummary {
  const latest = incoming.checkedAt >= current.checkedAt ? incoming : current
  const other = latest === incoming ? current : incoming
  const sameFeed = latest.feed && other.feed && latest.feed.id === other.feed.id && latest.feed.version === other.feed.version
  const retainMetadata = sameFeed && latest.loadedAt !== null && other.loadedAt !== null && other.loadedAt > latest.loadedAt
  return replaceEqualDeep(current, retainMetadata ? { ...latest, metadata: other.metadata, loadedAt: other.loadedAt } : latest)
}
function matchingRequests(key: QueryKey, expected: Map<string, string>): Set<string> {
  const inputs = key[1] as SummaryRequest[]
  return new Set(inputs.filter(value => expected.get(value.cardId) === hashKey([value])).map(value => value.cardId))
}
function expectedRequests(cards: readonly LiveCard[]) {
  return new Map(cards.map(card => [card.cardId, hashKey([request(card)])]))
}
function summaryFromRead(cardId: string, state: LiveCardReadResult): LiveCardSummary {
  return {
    cardId,
    definitionAvailable: state.definition != null,
    feed: state.definition ?? state.snapshot?.result.feed ?? null,
    checkedAt: state.checkedAt,
    loadedAt: state.snapshot?.loadedAt ?? null,
    metadata: state.metadata,
  }
}
function mergeSummaryResponse(client: QueryClient, cards: readonly LiveCard[], incoming: LiveCardSummary[]): LiveCardSummary[] {
  const expected = expectedRequests(cards)
  const merged = new Map(incoming.map(summary => [summary.cardId, summary]))
  for (const query of client.getQueryCache().findAll({ queryKey: LIVE_CARD_SUMMARIES_QUERY_KEY })) {
    const matching = matchingRequests(query.queryKey, expected)
    for (const summary of (query.state.data as LiveCardSummary[] | undefined) ?? []) {
      const current = merged.get(summary.cardId)
      if (current && matching.has(summary.cardId))
        merged.set(summary.cardId, mergeLiveCardSummary(current, summary))
    }
  }
  for (const card of cards) {
    const current = merged.get(card.cardId)
    const query = client.getQueryState<LiveCardReadResult>(["card", card.cardId])
    const state = query?.data
    if (!current || !state || query.isInvalidated || !matchesLiveCardResult(card, state))
      continue
    merged.set(card.cardId, mergeLiveCardSummary(current, summaryFromRead(card.cardId, state)))
  }
  return incoming.map(summary => merged.get(summary.cardId)!)
}
export function getLiveCardSummariesQueryOptions(cards: readonly LiveCard[], client: QueryClient) {
  const inputs = cards.map(request).sort((a, b) => a.cardId.localeCompare(b.cardId))
  return queryOptions({
    queryKey: [...LIVE_CARD_SUMMARIES_QUERY_KEY, inputs],
    queryFn: async (queryContext) => {
      if (!inputs.length)
        return []
      const summaries = await actions.liveCard.readSummaries({ cardIds: inputs.map(card => card.cardId) }, { signal: queryContext.signal })
      queryContext.signal.throwIfAborted()
      return mergeSummaryResponse(client, cards, summaries)
    },
    gcTime: 5 * 60000,
    staleTime: Infinity,
    retry: false,
    networkMode: "always",
  })
}
function updateCachedSummaries(client: QueryClient, cards: readonly LiveCard[], incoming: LiveCardSummary[]): void {
  const expected = expectedRequests(cards)
  const byId = new Map(incoming.map(summary => [summary.cardId, summary]))
  for (const query of client.getQueryCache().findAll({ queryKey: LIVE_CARD_SUMMARIES_QUERY_KEY })) {
    const matching = matchingRequests(query.queryKey, expected)
    if (!matching.size)
      continue
    client.setQueryData<LiveCardSummary[]>(query.queryKey, current => current?.map((summary) => {
      const next = matching.has(summary.cardId) ? byId.get(summary.cardId) : undefined
      if (!next)
        return summary
      const merged = mergeLiveCardSummary(summary, next)
      // Timestamps are bookkeeping; item-only refreshes should not rerender search.
      return isEqual([summary.definitionAvailable, summary.feed, summary.metadata], [merged.definitionAvailable, merged.feed, merged.metadata]) ? summary : merged
    }))
  }
}
export function updateLiveCardSummary(client: QueryClient, card: LiveCard, state: LiveCardReadResult): void {
  if (matchesLiveCardResult(card, state))
    updateCachedSummaries(client, [card], [summaryFromRead(card.cardId, state)])
}
export async function refreshLiveCardSummaries(client: QueryClient, cards: readonly LiveCard[]): Promise<void> {
  const expected = expectedRequests(cards)
  const matching = { predicate: (query: {
    queryKey: QueryKey
  }) => query.queryKey[0] === LIVE_CARD_SUMMARIES_QUERY_KEY[0] && matchingRequests(query.queryKey, expected).size > 0 }
  if (!cards.length || !client.getQueryCache().findAll(matching).length)
    return
  try {
    const options = getLiveCardSummariesQueryOptions(cards, client)
    // A matching in-flight read may predate this Source change.
    await client.cancelQueries({ queryKey: options.queryKey, exact: true })
    const summaries = await client.fetchQuery({ ...options, staleTime: 0 })
    updateCachedSummaries(client, cards, summaries)
  } catch (error) {
    if (error instanceof CancelledError)
      return
    // Retain the last presentation and let normal query error/reconnect handling recover.
    await client.invalidateQueries(matching)
  }
}
