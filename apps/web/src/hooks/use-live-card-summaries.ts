import type { LiveCard } from "@newsnext/sdk/models"
import type { Accessor } from "solid-js"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { displayQuery } from "@/lib/display-query"
import { getLiveCardSummariesQueryOptions } from "@/lib/feed/live-card-summaries"

export function useLiveCardSummaries(cards: Accessor<readonly LiveCard[]>) {
  const client = useQueryClient()
  return displayQuery(useQuery(() => getLiveCardSummariesQueryOptions(cards(), client)))
}
