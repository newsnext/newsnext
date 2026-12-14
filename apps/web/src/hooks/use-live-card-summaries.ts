import { useQueryClient } from "@tanstack/solid-query"
import { displayQuery } from "@/lib/display-query"
import { createLiveCardPresentationSelector } from "@/lib/feed/live-card-presentation"
import { getLiveCardSummariesQueryOptions } from "@/lib/feed/live-card-summaries"
import { applicationData } from "@/store/board"

export function useLiveCardSummaries() {
  const client = useQueryClient()
  const select = createLiveCardPresentationSelector()
  return displayQuery(() => ({
    ...getLiveCardSummariesQueryOptions(Object.entries(applicationData().liveCards).map(([cardId, card]) => ({ ...card, cardId })), client),
    select,
  }))
}
