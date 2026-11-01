import type { Accessor } from "solid-js"
import type { Board } from "@/lib/board"
import type { LiveCard } from "@/lib/feed"
import type { FeedDescriptor } from "@/typings/feed"
import { toBoard, toLiveCard } from "@newsnext/application/application/index"
import { createMemo } from "solid-js"
import { createFeedPlaceholder } from "@/lib/feed"
import { applicationData } from "@/store/board"

export interface NowLayerLiveCard {
  boardId: string
  descriptor: FeedDescriptor
  liveCard: Accessor<LiveCard>
}
interface NowLayerLiveCardsResult {
  currentBoard: Board
  liveCardsByCardId: Record<string, NowLayerLiveCard>
  cardIds: string[]
}
export function useNowLayerLiveCards(boardId: Accessor<string>): NowLayerLiveCardsResult {
  const board = createMemo(() => toBoard(applicationData(), boardId()))
  const ids = createMemo(() => applicationData().boards[boardId()]?.nowLayer.liveCards ?? [])
  const entries = createMemo(() => Object.fromEntries(ids().flatMap((cardId) => {
    const stored = applicationData().liveCards[cardId]
    if (!stored)
      return []
    return [[cardId, { get boardId() {
      return boardId()
    }, get descriptor() {
      const card = applicationData().liveCards[cardId]!
      return createFeedPlaceholder(card.feedId, card.source)
    }, liveCard: () => toLiveCard(cardId, applicationData().liveCards[cardId]!) }]]
  })))
  return { get currentBoard() {
    return board()
  }, get liveCardsByCardId() {
    return entries()
  }, get cardIds() {
    return ids()
  } }
}
