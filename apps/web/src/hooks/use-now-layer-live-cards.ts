import type { Accessor } from "solid-js"
import { toLiveCard } from "@newsnext/application/application/index"
import { createMemo } from "solid-js"
import { createLiveCard } from "@/lib/feed"
import { applicationData } from "@/store/board"
import { useLiveCardSummaries } from "./use-live-card-summaries"

export function useNowLayerLiveCards(boardId: Accessor<string>) {
  const board = () => applicationData().boards[boardId()]
  const ids = createMemo(() => board()?.nowLayer.liveCards.filter(id => applicationData().liveCards[id]) ?? [])
  const summaries = useLiveCardSummaries()
  return {
    get boardName() {
      return board()?.name
    },
    get cardIds() {
      return ids()
    },
    feed(id: string) {
      const card = toLiveCard(id, applicationData().liveCards[id]!)
      return createLiveCard(card, boardId(), summaries.byId().get(id))
    },
  }
}
