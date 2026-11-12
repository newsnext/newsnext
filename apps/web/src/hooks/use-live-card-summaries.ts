import type { LiveCardSummary } from "@newsnext/sdk/models"
import { useQueryClient } from "@tanstack/solid-query"
import { isEqual } from "es-toolkit"
import { displayQuery } from "@/lib/display-query"
import { getLiveCardSummariesQueryOptions } from "@/lib/feed/live-card-summaries"
import { applicationData } from "@/store/board"

export function useLiveCardSummaries() {
  const client = useQueryClient()
  let displayed: LiveCardSummary[] | undefined
  const select = (summaries: LiveCardSummary[]) => {
    const presentation = (values: LiveCardSummary[]) => values.map(({ revision: _revision, ...summary }) => summary)
    if (!displayed || !isEqual(presentation(displayed), presentation(summaries)))
      displayed = summaries
    return displayed
  }
  return displayQuery(() => ({
    ...getLiveCardSummariesQueryOptions(Object.entries(applicationData().liveCards).map(([cardId, card]) => ({ ...card, cardId })), client),
    select,
  }))
}
