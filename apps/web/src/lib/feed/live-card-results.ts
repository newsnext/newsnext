import type { FeedLoadResponse, LiveCardReadResult, StoredLiveCard } from "@newsnext/sdk/models"
import type { QueryClient } from "@tanstack/solid-query"
import { hashKey, replaceEqualDeep } from "@tanstack/solid-query"
import { actions } from "@/lib/actions"
import { runCardRead } from "./live-card-read-queue"
import { getFeedQueryKey } from "./query-target"
/** A late snapshot or request must not replace a newer background result. */
export function shareLiveCardResult(previous: unknown, incoming: unknown): LiveCardReadResult {
  const current = previous as LiveCardReadResult | undefined
  const next = incoming as LiveCardReadResult
  if (current && current.checkedAt > next.checkedAt)
    return current
  const before = current?.snapshot
  const after = next.snapshot
  const sameRequest = before && after
    && hashKey([current?.request, before.result.feed.id, before.result.feed.version, before.params])
    === hashKey([next.request, after.result.feed.id, after.result.feed.version, after.params])
  const keepPrevious = sameRequest && (before.loadedAt > after.loadedAt || (before.loadedAt === after.loadedAt && before.fetchedAt > after.fetchedAt))
  return replaceEqualDeep(current, keepPrevious ? { ...next, snapshot: before, metadata: current?.metadata } : next)
}
export function isLiveCardReadResult(data: FeedLoadResponse | LiveCardReadResult | undefined): data is LiveCardReadResult {
  return data !== undefined && "snapshot" in data
}
export function isLiveCardDefinitionMissing(data: FeedLoadResponse | LiveCardReadResult | undefined): boolean {
  return isLiveCardReadResult(data) && data.definition === null
}
export function matchesLiveCardResult(card: StoredLiveCard, state: LiveCardReadResult): boolean {
  return hashKey([state.request]) === hashKey([{
    feedId: card.feedId,
    params: card.patch.params ?? {},
    initialMetadata: card.initialMetadata,
  }])
}
export function setLiveCardResult(client: QueryClient, cardId: string, result: LiveCardReadResult): LiveCardReadResult {
  const key = getFeedQueryKey({ cardId })
  const current = client.getQueryData<LiveCardReadResult>(key)
  const next = shareLiveCardResult(current, result)
  if (next !== current)
    client.setQueryData(key, next, { updatedAt: result.checkedAt })
  return next
}
/** Snapshot hydration and refresh share one result; a failed refresh retains hydrated data. */
export async function loadLiveCardResult(client: QueryClient, cardId: string, signal: AbortSignal): Promise<LiveCardReadResult> {
  signal.throwIfAborted()
  const key = getFeedQueryKey({ cardId })
  let current = client.getQueryData<LiveCardReadResult>(key)
  if (!current || current.definition === null || client.getQueryState(key)?.isInvalidated) {
    try {
      const result = await runCardRead(signal, () => actions.liveCard.readSnapshot({ cardId }))
      signal.throwIfAborted()
      const previous = client.getQueryData<LiveCardReadResult>(key)
      // A parameter edit can invalidate the persisted snapshot. Keep the visible
      // content while refreshing, but never revive it for a missing definition.
      const retained = !result.snapshot && result.definition && previous?.snapshot?.result.feed.id === result.definition.id && previous.snapshot.result.feed.version === result.definition.version
        ? { ...result, snapshot: previous.snapshot, request: previous.request, metadata: previous.metadata }
        : result
      current = setLiveCardResult(client, cardId, retained)
    } catch (error) {
      // A failed snapshot read must not prevent a live load from recovering.
      signal.throwIfAborted()
      if (current?.definition === null)
        throw error
    }
  }
  signal.throwIfAborted()
  if (current?.definition === null)
    return current
  const result = await runCardRead(signal, () => actions.liveCard.load({ cardId }))
  signal.throwIfAborted()
  return shareLiveCardResult(client.getQueryData(key), result)
}
