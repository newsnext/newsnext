import type { LiveCardReadResult, LiveCardSummary, StoredLiveCard } from "@newsnext/sdk/models"
import type { QueryClient } from "@tanstack/solid-query"
import { hashKey, replaceEqualDeep } from "@tanstack/solid-query"

export const LIVE_CARD_SUMMARIES_QUERY_KEY = ["live-card-summaries"] as const
export function getLiveCardInputKey(card: Pick<StoredLiveCard, "feedId" | "patch" | "initialMetadata">): string {
  return hashKey([{ feedId: card.feedId, params: card.patch.params ?? {}, initialMetadata: card.initialMetadata }])
}
/** HTTP reads and SSE updates carry the same daemon-ordered presentation. */
export function shareLiveCardResult<T extends LiveCardSummary>(previous: T | undefined, incoming: T): T {
  return previous && previous.revision > incoming.revision ? previous : replaceEqualDeep(previous, incoming)
}
export function matchesLiveCardResult(card: StoredLiveCard, state: LiveCardSummary): boolean {
  return hashKey(JSON.parse(state.inputKey)) === getLiveCardInputKey(card)
}

export function isLiveCardPresentationCurrent(client: QueryClient, state: LiveCardSummary): boolean {
  const summary = client.getQueryData<LiveCardSummary[]>(LIVE_CARD_SUMMARIES_QUERY_KEY)?.find(value => value.cardId === state.cardId)
  return !summary || state.revision >= summary.revision
}

export function setLiveCardPresentation(client: QueryClient, state: LiveCardReadResult): void {
  if (!client.getQueryState(LIVE_CARD_SUMMARIES_QUERY_KEY))
    return
  const { content: _content, ...incoming } = state
  client.setQueryData<LiveCardSummary[]>(LIVE_CARD_SUMMARIES_QUERY_KEY, (current = []) => {
    if (!current.some(summary => summary.cardId === incoming.cardId))
      return [...current, incoming]
    return current.map(summary => summary.cardId === incoming.cardId ? shareLiveCardResult(summary, incoming) : summary)
  })
}
