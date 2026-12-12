import type { LiveCardReadResult, LiveCardSummary, StoredLiveCard } from "@newsnext/sdk/models"
import type { QueryClient } from "@tanstack/solid-query"
import { hashKey, replaceEqualDeep } from "@tanstack/solid-query"

export const LIVE_CARD_SUMMARIES_QUERY_KEY = ["live-card-summaries"] as const
export function getLiveCardInputKey(card: Pick<StoredLiveCard, "feedId" | "patch" | "initialMetadata">): string {
  return hashKey([{ feedId: card.feedId, params: card.patch.params ?? {}, initialMetadata: card.initialMetadata }])
}
/** Reads and pushed updates carry the same daemon-ordered presentation. */
export function shareLiveCardResult<T extends LiveCardSummary>(previous: T | undefined, incoming: T): T {
  return previous && previous.revision > incoming.revision ? previous : replaceEqualDeep(previous, incoming)
}
export function matchesLiveCardResult(card: StoredLiveCard, state: LiveCardSummary): boolean {
  let input: unknown
  try {
    input = JSON.parse(state.inputKey)
  } catch {
    return false
  }
  return Array.isArray(input) && hashKey(input) === getLiveCardInputKey(card)
}

export function isLiveCardPresentationCurrent(client: QueryClient, state: LiveCardSummary): boolean {
  const summary = client.getQueryData<LiveCardSummary[]>(LIVE_CARD_SUMMARIES_QUERY_KEY)?.find(value => value.cardId === state.cardId)
  return !summary || state.revision >= summary.revision
}

export function setLiveCardPresentation(client: QueryClient, state: LiveCardSummary & { content?: LiveCardReadResult["content"] }): void {
  if (!client.getQueryState(LIVE_CARD_SUMMARIES_QUERY_KEY))
    return
  const { content: _content, ...incoming } = state
  client.setQueryData<LiveCardSummary[]>(LIVE_CARD_SUMMARIES_QUERY_KEY, (current = []) => {
    const existing = current.find(summary => summary.cardId === incoming.cardId)
    if (!existing)
      return [...current, incoming]
    if (existing.revision >= incoming.revision)
      return undefined
    return current.map(summary => summary === existing ? incoming : summary)
  })
}
