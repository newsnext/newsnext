import type { FeedLoadResponse, LiveCardReadResult, StoredLiveCard } from "@newsnext/sdk/models"
import type { QueryClient } from "@tanstack/solid-query"
import { actions } from "@/lib/actions"
import { isLiveCardPresentationCurrent, matchesLiveCardResult, setLiveCardPresentation, shareLiveCardResult } from "./live-card-presentation"
import { getFeedQueryKey } from "./query-target"

export function isLiveCardReadResult(data: FeedLoadResponse | LiveCardReadResult | undefined): data is LiveCardReadResult {
  return data !== undefined && "content" in data
}
export function isLiveCardDefinitionMissing(data: FeedLoadResponse | LiveCardReadResult | undefined): boolean {
  return isLiveCardReadResult(data) && data.definitionStatus === "missing"
}
export function setLiveCardResult(client: QueryClient, cardId: string, result: LiveCardReadResult): LiveCardReadResult {
  const key = getFeedQueryKey({ cardId })
  const current = client.getQueryData<LiveCardReadResult>(key)
  const next = shareLiveCardResult(current, result)
  if (next !== current)
    client.setQueryData(key, next)
  setLiveCardPresentation(client, next)
  return next
}
/** Reject late event updates even when a lightweight catalog read is newer. */
export function applyLiveCardResult(client: QueryClient, card: StoredLiveCard, result: LiveCardReadResult): void {
  if (!matchesLiveCardResult(card, result) || !isLiveCardPresentationCurrent(client, result))
    return
  if (client.getQueryState(getFeedQueryKey({ cardId: result.cardId })))
    setLiveCardResult(client, result.cardId, result)
  else
    setLiveCardPresentation(client, result)
}
/** Hydrate first, then refresh. Query retains successful data if refreshing fails. */
export async function loadLiveCardResult(client: QueryClient, cardId: string, signal: AbortSignal): Promise<LiveCardReadResult> {
  signal.throwIfAborted()
  const key = getFeedQueryKey({ cardId })
  let current = client.getQueryData<LiveCardReadResult>(key)
  if (!current || current.definitionStatus !== "available" || client.getQueryState(key)?.isInvalidated) {
    try {
      const result = await actions.liveCard.readSnapshot({ cardId }, { signal, previousItems: current?.content?.items })
      signal.throwIfAborted()
      // After an edit, keep the previous view on screen until new content is ready.
      // Its inputKey stays unchanged, so it cannot masquerade as the new request.
      if (result.content || !current?.content || result.definitionStatus === "missing")
        current = setLiveCardResult(client, cardId, result)
    } catch (error) {
      signal.throwIfAborted()
      if (current?.definitionStatus === "missing")
        throw error
    }
  }
  signal.throwIfAborted()
  if (current?.definitionStatus === "missing")
    return current
  const result = await actions.liveCard.load({ cardId }, { signal, previousItems: current?.content?.items })
  signal.throwIfAborted()
  return setLiveCardResult(client, cardId, result)
}
