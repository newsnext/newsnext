import type { FeedLoadResponse, LiveCardReadResult, StoredLiveCard } from "@newsnext/sdk/models"
import type { QueryClient } from "@tanstack/solid-query"
import { isLiveCardPresentationCurrent, matchesLiveCardResult, setLiveCardPresentation, shareLiveCardResult } from "./live-card-presentation"
import { getFeedQueryKey } from "./query-target"

export function isLiveCardReadResult(data: FeedLoadResponse | LiveCardReadResult | undefined): data is LiveCardReadResult {
  return data !== undefined && "definitionStatus" in data
}
export function isLiveCardDefinitionMissing(data: FeedLoadResponse | LiveCardReadResult | undefined): boolean {
  return isLiveCardReadResult(data) && data.definitionStatus === "missing"
}
export function setLiveCardResult(client: QueryClient, result: LiveCardReadResult): LiveCardReadResult {
  const key = getFeedQueryKey({ cardId: result.id })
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
  if (client.getQueryState(getFeedQueryKey({ cardId: result.id })))
    setLiveCardResult(client, result)
  else
    setLiveCardPresentation(client, result)
}
