import type { LiveCard, LiveCardSummary } from "@newsnext/sdk/models"
import type { QueryClient } from "@tanstack/solid-query"
import { queryOptions } from "@tanstack/solid-query"
import { actions } from "@/lib/actions"
import { LIVE_CARD_SUMMARIES_QUERY_KEY, matchesLiveCardResult, shareLiveCardResult } from "./live-card-presentation"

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
