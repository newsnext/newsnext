import { useQueryClient } from "@tanstack/solid-query"
import { createMemo } from "solid-js"
import { displayQuery } from "@/lib/display-query"
import { createLiveCardPresentationSelector } from "@/lib/feed/live-card-presentation"
import { getLiveCardSummariesQueryOptions } from "@/lib/feed/live-card-summaries"
import { applicationData } from "@/store/board"

export function useLiveCardSummaries() {
  const client = useQueryClient()
  const select = createLiveCardPresentationSelector()
  const query = displayQuery(() => ({
    ...getLiveCardSummariesQueryOptions(Object.entries(applicationData().liveCards).map(([cardId, card]) => ({ ...card, cardId })), client),
    select,
  }))
  const byId = createMemo(() => new Map(query.data?.map(summary => [summary.cardId, summary])))
  return {
    byId,
    get isPending() {
      return query.isPending
    },
  }
}
