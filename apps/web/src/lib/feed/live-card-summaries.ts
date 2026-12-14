import type { LiveCard, LiveCardReadResult, LiveCardSummary, StoredLiveCard } from "@newsnext/sdk/models"
import type { QueryClient } from "@tanstack/solid-query"
import { queryOptions } from "@tanstack/solid-query"
import { actions } from "@/lib/actions"
import { isLiveCardPresentationCurrent, LIVE_CARD_SUMMARIES_QUERY_KEY, matchesLiveCardResult, setLiveCardPresentation, shareLiveCardResult } from "./live-card-presentation"
import { getFeedQueryKey } from "./query-target"

/** A summary signals that a retained full view may be stale. Never mix their fields. */
export function applyLiveCardSummary(client: QueryClient, card: StoredLiveCard, summary: LiveCardSummary): void {
  if (!matchesLiveCardResult(card, summary) || !isLiveCardPresentationCurrent(client, summary))
    return
  const queryKey = getFeedQueryKey({ cardId: summary.cardId })
  const state = client.getQueryState<LiveCardReadResult>(queryKey)
  if (state?.data && state.data.revision >= summary.revision)
    return
  setLiveCardPresentation(client, summary)
  if (!state)
    return

  // A card can become active before the daemon receives its watch update.
  // Let the shared read finish first. Only catch up if it still trails the event.
  const catchUp = () => {
    const current = client.getQueryState<LiveCardReadResult>(queryKey)
    if (current?.fetchStatus === "idle" && !current.isInvalidated && (!current.data || current.data.revision < summary.revision))
      void client.invalidateQueries({ queryKey, exact: true })
  }
  const pending = state.fetchStatus !== "idle" && client.getQueryCache().find({ queryKey, exact: true })?.promise
  if (pending)
    void pending.then(catchUp, catchUp)
  else
    catchUp()
}

/** Board and search share one presentation cache; full content stays per card. */
export function getLiveCardSummariesQueryOptions(cards: readonly LiveCard[], client: QueryClient) {
  return queryOptions({
    queryKey: LIVE_CARD_SUMMARIES_QUERY_KEY,
    queryFn: async ({ signal }) => {
      const summaries = cards.length
        ? await actions.liveCard.readSummaries({ cardIds: cards.map(card => card.cardId).sort() }, { signal })
        : []
      signal.throwIfAborted()
      const current = new Map(client.getQueryData<LiveCardSummary[]>(LIVE_CARD_SUMMARIES_QUERY_KEY)?.map(summary => [summary.cardId, summary]))
      const inputs = new Map(cards.map(card => [card.cardId, card]))
      return summaries.flatMap((summary) => {
        const card = inputs.get(summary.cardId)
        return card && matchesLiveCardResult(card, summary)
          ? [shareLiveCardResult(current.get(card.cardId), summary)]
          : []
      })
    },
    gcTime: 5 * 60000,
    staleTime: Infinity,
    retry: false,
    networkMode: "always",
  })
}
