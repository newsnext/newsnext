import type { LiveCard } from "@newsnext/sdk/models"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { getLiveCardSummariesQueryOptions } from "@/lib/feed/card-summaries"

export function useLiveCardSummaries(cards: readonly LiveCard[]) {
  return useQuery(getLiveCardSummariesQueryOptions(cards, useQueryClient()))
}
