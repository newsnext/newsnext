import type { Board, FeedMetadata, LiveCard, LiveCardPatch, LiveCardSummary } from "@newsnext/sdk/models"
import type { FeedDescriptor, LiveCardViewModel } from "@/types/feed"
import { resolveLiveCardMetadata } from "@newsnext/application/feed/live-cards"
import { LIVE_CARD_METADATA_KEYS } from "@newsnext/sdk/models"
import { pick } from "es-toolkit"

export { mergeLiveCardPatch } from "@newsnext/application/feed/live-cards"
export type { LiveCard, LiveCardMetadata, LiveCardPatch } from "@newsnext/sdk/models"
export function applyLiveCardPatch<BoardId extends string | null>(liveCard: Omit<LiveCardViewModel, "metadata" | "feedMetadata" | "boardId"> & {
  boardId: BoardId
  metadata: FeedMetadata
}, patch: LiveCardPatch, resolvedMetadata?: FeedMetadata): LiveCardViewModel & { boardId: BoardId } {
  const metadata = pick(patch.metadata ?? {}, LIVE_CARD_METADATA_KEYS)
  return {
    ...liveCard,
    ...resolveLiveCardMetadata({
      defaults: resolvedMetadata ?? liveCard.metadata,
      cardDefaults: resolvedMetadata === undefined ? liveCard.cardDefaults : undefined,
      overrides: metadata,
    }),
    metadataValue: metadata,
    paramsValue: patch.params,
  }
}
/** Rebase the descriptor while keeping the resolved presentation and user overrides. */
export function applyFeedDescriptor(liveCard: LiveCardViewModel, descriptor: FeedDescriptor, resolvedMetadata = liveCard.feedMetadata): LiveCardViewModel {
  return {
    ...descriptor,
    id: liveCard.id,
    feedId: liveCard.feedId,
    browserConnectionId: liveCard.browserConnectionId,
    boardId: liveCard.boardId,
    createdAt: liveCard.createdAt,
    cardDefaults: liveCard.cardDefaults,
    metadataValue: liveCard.metadataValue,
    paramsValue: liveCard.paramsValue,
    ...resolveLiveCardMetadata({ defaults: resolvedMetadata, overrides: liveCard.metadataValue }),
  }
}
// Keep the saved source visible even when its definition is unavailable.
export function createLiveCard(card: LiveCard, boardId: string, summary?: Pick<LiveCardSummary, "feed" | "metadata">) {
  return applyLiveCardPatch({
    source: card.source,
    version: 0,
    network: [],
    ...summary?.feed,
    metadata: summary?.metadata ?? {},
    id: card.cardId,
    feedId: card.feedId,
    browserConnectionId: card.browserConnectionId,
    boardId,
    createdAt: card.createdAt,
    cardDefaults: card.metadata,
  }, card.patch, summary?.metadata)
}

export function buildCardSearchGroups(boards: readonly Pick<Board, "id" | "name" | "nowLayer">[], summaries: ReadonlyMap<string, LiveCardSummary>) {
  return boards.flatMap(({ id, name, nowLayer }) => {
    if (!nowLayer.liveCards.length) return []
    const items = [...nowLayer.liveCards]
      .sort((a, b) => a.feedId.localeCompare(b.feedId) || a.createdAt - b.createdAt)
      .map(card => createLiveCard(card, id, summaries.get(card.cardId)))
    return [{ id, name, items }]
  })
}
