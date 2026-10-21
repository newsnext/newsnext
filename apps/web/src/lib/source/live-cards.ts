import type { LiveCard, LiveCardPatch, SourcePresentationMetadata } from "@newsnext/sdk/models"
import type { LiveCardViewModel, SourceDescriptor } from "@/typings/source"
import { SOURCE_PRESENTATION_METADATA_KEYS, sourceText, sourceTextParts } from "@newsnext/sdk/models"
import { pick } from "es-toolkit"

export { mergeLiveCardPatch } from "@newsnext/application/source/live-cards"

export type { LiveCard, LiveCardMetadata, LiveCardPatch } from "@newsnext/sdk/models"

export function applyLiveCardPatch(
  liveCard: Omit<LiveCardViewModel, "metadata"> & { metadata: SourcePresentationMetadata },
  patch: LiveCardPatch,
): LiveCardViewModel {
  const metadata = pick(patch.metadata ?? {}, SOURCE_PRESENTATION_METADATA_KEYS)

  return {
    ...liveCard,
    ...projectSourceMetadata(liveCard.metadata, liveCard.initialMetadata, metadata),
    metadataValue: metadata,
    paramsValue: patch.params,
  }
}

/** Rebase a card view onto its Source descriptor, preserving patch overrides. */
export function applySourceDescriptor(
  liveCard: LiveCardViewModel,
  descriptor: SourceDescriptor,
): LiveCardViewModel {
  return {
    ...descriptor,
    id: liveCard.id,
    sourceId: liveCard.sourceId,
    boardId: liveCard.boardId,
    createdAt: liveCard.createdAt,
    workerId: liveCard.workerId,
    initialMetadata: liveCard.initialMetadata,
    metadataValue: liveCard.metadataValue,
    paramsValue: liveCard.paramsValue,
    ...projectSourceMetadata(descriptor.metadata, liveCard.initialMetadata, liveCard.metadataValue),
  }
}

export function createLiveCard(
  source: SourceDescriptor,
  card: LiveCard,
  boardId: string | null = null,
): LiveCardViewModel {
  return applyLiveCardPatch({
    ...source,
    id: card.cardId,
    sourceId: card.sourceId,
    boardId,
    createdAt: card.createdAt,
    workerId: card.workerId,
    initialMetadata: card.initialMetadata,
  }, card.patch)
}

export function createSourcePlaceholder(
  sourceId: string,
  provider: SourceDescriptor["provider"],
): SourceDescriptor {
  return {
    id: sourceId,
    version: 0,
    capabilities: { cookies: [], network: [] },
    metadata: { title: sourceId },
    provider,
  }
}

export function buildLiveCards({
  sources,
  liveCards,
  boardId,
  boardCardIds,
}: {
  sources: SourceDescriptor[]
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

    const currentLiveCards = liveCardGroups.get(card.sourceId) ?? []
    currentLiveCards.push(card)
    liveCardGroups.set(card.sourceId, currentLiveCards)
  })

  const descriptorsById = new Map(sources.map(source => [source.id, source]))
  const ordered = [...liveCardGroups.entries()].sort(([a], [b]) => a.localeCompare(b))
  return ordered.flatMap(([sourceId, cards]) => {
    // Missing definition: keep the card with a generic placeholder so it
    // explains itself instead of disappearing. Appearance snapshots upgrade
    // this placeholder once the load result arrives.
    const source = descriptorsById.get(sourceId)
    return cards
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(card => createLiveCard(source ?? createSourcePlaceholder(sourceId, card.provider), card, boardId))
  })
}

export function applySourceLoaderMetadata(
  liveCard: LiveCardViewModel,
  metadata: SourcePresentationMetadata | undefined,
): LiveCardViewModel {
  if (!metadata) {
    return liveCard
  }

  return {
    ...liveCard,
    ...projectSourceMetadata(
      { ...liveCard.metadata, title: liveCard.titleParts ?? liveCard.metadata.title },
      metadata,
      liveCard.metadataValue,
    ),
  }
}

/** Resolve provided presentation fields and derive both title forms from the same value. */
function projectSourceMetadata(...values: (SourcePresentationMetadata | undefined)[]) {
  const metadata: SourcePresentationMetadata = {}
  for (const value of values) {
    for (const key of SOURCE_PRESENTATION_METADATA_KEYS) {
      if (value?.[key] !== undefined) Object.assign(metadata, { [key]: value[key] })
    }
  }
  const titleParts = sourceTextParts(metadata.title)
  return { metadata: { ...metadata, title: sourceText(titleParts) || undefined }, titleParts }
}
