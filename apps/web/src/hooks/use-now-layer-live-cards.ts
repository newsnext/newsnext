import type { FeedMetadata } from "@newsnext/sdk/models"
import type { Accessor } from "solid-js"
import type { Board } from "@/lib/board"
import type { LiveCard } from "@/lib/feed"
import type { FeedDescriptor } from "@/types/feed"
import { toBoard, toLiveCard } from "@newsnext/application/application/index"
import { createMemo } from "solid-js"
import { resolveCardDescriptor } from "@/lib/feed/live-cards"
import { applicationData } from "@/store/board"
import { useLiveCardSummaries } from "./use-live-card-summaries"

export interface NowLayerLiveCard {
  boardId: string
  descriptor: FeedDescriptor
  resolvedMetadata?: FeedMetadata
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
  const summaries = useLiveCardSummaries()
  const summariesById = createMemo(() => new Map(summaries.data?.map(summary => [summary.cardId, summary])))
  const entries = createMemo(() => Object.fromEntries(ids().flatMap((cardId) => {
    const stored = applicationData().liveCards[cardId]
    if (!stored)
      return []
    return [[cardId, { get boardId() {
      return boardId()
    }, get descriptor() {
      const card = applicationData().liveCards[cardId]!
      return resolveCardDescriptor(toLiveCard(cardId, card), summariesById().get(cardId))
    }, get resolvedMetadata() {
      return summariesById().get(cardId)?.metadata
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
