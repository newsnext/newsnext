import type { FeedMetadata, LiveCard, LiveCardPatch, LiveCardSummary } from "@newsnext/sdk/models"
import type { FeedDescriptor, LiveCardViewModel } from "@/types/feed"
import { resolveLiveCardMetadata } from "@newsnext/application/feed/live-cards"
import { LIVE_CARD_METADATA_KEYS } from "@newsnext/sdk/models"
import { pick } from "es-toolkit"

export { mergeLiveCardPatch } from "@newsnext/application/feed/live-cards"
export type { LiveCard, LiveCardMetadata, LiveCardPatch } from "@newsnext/sdk/models"
export function applyLiveCardPatch(liveCard: Omit<LiveCardViewModel, "metadata" | "feedMetadata"> & {
  metadata: FeedMetadata
}, patch: LiveCardPatch, resolvedMetadata?: FeedMetadata): LiveCardViewModel {
  const metadata = pick(patch.metadata ?? {}, LIVE_CARD_METADATA_KEYS)
  return {
    ...liveCard,
    ...resolveLiveCardMetadata({
      defaults: resolvedMetadata ?? liveCard.metadata,
      initialMetadata: resolvedMetadata === undefined ? liveCard.initialMetadata : undefined,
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
    boardId: liveCard.boardId,
    createdAt: liveCard.createdAt,
    initialMetadata: liveCard.initialMetadata,
    metadataValue: liveCard.metadataValue,
    paramsValue: liveCard.paramsValue,
    ...resolveLiveCardMetadata({ defaults: resolvedMetadata, overrides: liveCard.metadataValue }),
  }
}
export function createLiveCard(feed: FeedDescriptor, card: LiveCard, boardId: string | null = null, resolvedMetadata?: FeedMetadata): LiveCardViewModel {
  return applyLiveCardPatch({
    ...feed,
    id: card.cardId,
    feedId: card.feedId,
    boardId,
    createdAt: card.createdAt,
    initialMetadata: card.initialMetadata,
  }, card.patch, resolvedMetadata)
}
export function createFeedPlaceholder(feedId: string, source: FeedDescriptor["source"]): FeedDescriptor {
  return {
    id: feedId,
    version: 0,
    capabilities: { cookies: [], network: [] },
    metadata: { title: [source.title] },
    source,
  }
}
export function resolveCardDescriptor(card: LiveCard, summary: LiveCardSummary | undefined): FeedDescriptor {
  return { ...createFeedPlaceholder(card.feedId, card.source), ...summary?.feed, metadata: summary?.metadata ?? {} }
}
export function buildLiveCards(options: {
  summaries?: readonly LiveCardSummary[]
  liveCards: LiveCard[]
  boardId: string | null
  boardCardIds?: readonly string[]
}): LiveCardViewModel[] {
  const liveCardGroups = new Map<string, LiveCard[]>()
  const visibleIds = options.boardCardIds ? new Set(options.boardCardIds) : undefined
  options.liveCards.forEach((card) => {
    if (visibleIds && !visibleIds.has(card.cardId)) {
      return
    }
    const currentLiveCards = liveCardGroups.get(card.feedId) ?? []
    currentLiveCards.push(card)
    liveCardGroups.set(card.feedId, currentLiveCards)
  })
  const summariesByCardId = new Map(options.summaries?.map(summary => [summary.cardId, summary]))
  const ordered = [...liveCardGroups.entries()].sort(([a], [b]) => a.localeCompare(b))
  return ordered.flatMap(([_feedId, cards]) => {
    // Missing definition: keep the card with a generic placeholder so it
    // explains itself instead of disappearing. Appearance snapshots upgrade
    // this placeholder once the load result arrives.
    return cards
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((card) => {
        const summary = summariesByCardId.get(card.cardId)
        return createLiveCard(resolveCardDescriptor(card, summary), card, options.boardId, summary?.metadata)
      })
  })
}
export function applyFeedMetadata(liveCard: LiveCardViewModel, metadata: FeedMetadata | undefined): LiveCardViewModel {
  if (!metadata) {
    return liveCard
  }
  return {
    ...liveCard,
    ...resolveLiveCardMetadata({ defaults: liveCard.feedMetadata, loaderMetadata: metadata, overrides: liveCard.metadataValue }),
  }
}
