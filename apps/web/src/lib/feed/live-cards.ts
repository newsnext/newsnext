import type { FeedMetadata, LiveCard, LiveCardMetadata, LiveCardPatch } from "@newsnext/sdk/models"
import type { FeedDescriptor, LiveCardViewModel } from "@/typings/feed"
import { FEED_METADATA_KEYS, feedEntityPart, feedText, feedTextParts, LIVE_CARD_METADATA_KEYS } from "@newsnext/sdk/models"
import { resolveFeedMetadata } from "@newsnext/source-engine/core"
import { pick } from "es-toolkit"

export { mergeLiveCardPatch } from "@newsnext/application/feed/live-cards"

export type { LiveCard, LiveCardMetadata, LiveCardPatch } from "@newsnext/sdk/models"

export function applyLiveCardPatch(
  liveCard: Omit<LiveCardViewModel, "metadata" | "feedMetadata"> & { metadata: FeedMetadata },
  patch: LiveCardPatch,
): LiveCardViewModel {
  const metadata = pick(patch.metadata ?? {}, LIVE_CARD_METADATA_KEYS)

  return {
    ...liveCard,
    ...projectFeedMetadata(mergeFeedMetadata(resolveFeedMetadata(liveCard, patch.params), liveCard.initialMetadata), metadata),
    metadataValue: metadata,
    paramsValue: patch.params,
  }
}

/** Rebase onto a definition or its already resolved snapshot, preserving user overrides. */
export function applyFeedDescriptor(
  liveCard: LiveCardViewModel,
  descriptor: FeedDescriptor,
  resolvedMetadata = resolveFeedMetadata(descriptor, liveCard.paramsValue),
): LiveCardViewModel {
  return {
    ...descriptor,
    id: liveCard.id,
    feedId: liveCard.feedId,
    boardId: liveCard.boardId,
    createdAt: liveCard.createdAt,
    workerId: liveCard.workerId,
    initialMetadata: liveCard.initialMetadata,
    metadataValue: liveCard.metadataValue,
    paramsValue: liveCard.paramsValue,
    ...projectFeedMetadata(mergeFeedMetadata(resolvedMetadata, liveCard.initialMetadata), liveCard.metadataValue),
  }
}

export function createLiveCard(
  feed: FeedDescriptor,
  card: LiveCard,
  boardId: string | null = null,
): LiveCardViewModel {
  return applyLiveCardPatch({
    ...feed,
    id: card.cardId,
    feedId: card.feedId,
    boardId,
    createdAt: card.createdAt,
    workerId: card.workerId,
    initialMetadata: card.initialMetadata,
  }, card.patch)
}

export function createFeedPlaceholder(
  feedId: string,
  source: FeedDescriptor["source"],
): FeedDescriptor {
  return {
    id: feedId,
    version: 0,
    capabilities: { cookies: [], network: [] },
    metadata: { name: feedId },
    source,
  }
}

export function buildLiveCards({
  feeds,
  liveCards,
  boardId,
  boardCardIds,
}: {
  feeds: FeedDescriptor[]
  liveCards: LiveCard[]
  boardId: string | null
  boardCardIds?: readonly string[]
}): LiveCardViewModel[] {
  const liveCardGroups = new Map<string, LiveCard[]>()
  const visibleIds = boardCardIds ? new Set(boardCardIds) : undefined

  liveCards.forEach((card) => {
    if (visibleIds && !visibleIds.has(card.cardId)) {
      return
    }

    const currentLiveCards = liveCardGroups.get(card.feedId) ?? []
    currentLiveCards.push(card)
    liveCardGroups.set(card.feedId, currentLiveCards)
  })

  const descriptorsById = new Map(feeds.map(feed => [feed.id, feed]))
  const ordered = [...liveCardGroups.entries()].sort(([a], [b]) => a.localeCompare(b))
  return ordered.flatMap(([feedId, cards]) => {
    // Missing definition: keep the card with a generic placeholder so it
    // explains itself instead of disappearing. Appearance snapshots upgrade
    // this placeholder once the load result arrives.
    const feed = descriptorsById.get(feedId)
    return cards
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(card => createLiveCard(feed ?? createFeedPlaceholder(feedId, card.source), card, boardId))
  })
}

export function applyFeedMetadata(
  liveCard: LiveCardViewModel,
  metadata: FeedMetadata | undefined,
): LiveCardViewModel {
  if (!metadata) {
    return liveCard
  }

  return {
    ...liveCard,
    ...projectFeedMetadata(
      mergeFeedMetadata(liveCard.feedMetadata, metadata),
      liveCard.metadataValue,
    ),
  }
}

/** Merge metadata updates before applying any explicit user overrides. */
function mergeFeedMetadata(current: FeedMetadata, incoming: FeedMetadata | undefined): FeedMetadata {
  const result = { ...current }
  for (const key of FEED_METADATA_KEYS) {
    if (incoming?.[key] !== undefined) Object.assign(result, { [key]: incoming[key] })
  }
  return result
}

/** Keep the collected metadata intact; the view and explicit title override are projections. */
function projectFeedMetadata(automaticMetadata: FeedMetadata, override?: LiveCardMetadata) {
  const parts = automaticMetadata.name ? [feedEntityPart({ ...automaticMetadata, name: automaticMetadata.name })] : []
  // A personal title changes the label, while the collection remains represented.
  const titleParts = override?.title !== undefined ? [{ ...parts[0], text: override.title }] : [...parts, ...feedTextParts(automaticMetadata.label)]
  return {
    feedMetadata: automaticMetadata,
    metadata: {
      title: feedText(titleParts) || undefined,
      badge: override?.badge ?? automaticMetadata.icon,
      home: override?.home ?? automaticMetadata.url,
      desc: override?.desc ?? automaticMetadata.description,
      type: override?.type ?? automaticMetadata.type,
    },
    titleParts,
  }
}
