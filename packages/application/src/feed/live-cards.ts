import type { FeedLoadResponse, FeedLoadResult, FeedMetadata, LiveCard, LiveCardMetadata, LiveCardPatch, LiveCardReadResult, LiveCardSummary } from "@newsnext/sdk/models"
import { FEED_METADATA_KEYS } from "@newsnext/sdk/models"
import { resolveFeedMetadata } from "@newsnext/source-engine/feed/metadata"
import { mergeFeedParamValues } from "./params"

export function mergeLiveCardPatch(current: LiveCardPatch | undefined, patch: LiveCardPatch): LiveCardPatch {
  return { params: current?.params || patch.params ? mergeFeedParamValues(current?.params, patch.params) : undefined, metadata: current?.metadata || patch.metadata ? { ...current?.metadata, ...patch.metadata } : undefined }
}

/** Preserve automatic collection identity independently of personal presentation overrides. */
export function resolveLiveCardMetadata({ defaults, initialMetadata, loaderMetadata, overrides }: {
  defaults: FeedMetadata
  initialMetadata?: FeedMetadata
  loaderMetadata?: FeedMetadata
  overrides?: LiveCardMetadata
}): { feedMetadata: FeedMetadata, metadata: LiveCardMetadata } {
  const feedMetadata = { ...defaults }
  for (const incoming of [initialMetadata, loaderMetadata]) {
    for (const key of FEED_METADATA_KEYS) {
      if (incoming?.[key] !== undefined) Object.assign(feedMetadata, { [key]: incoming[key] })
    }
  }
  return {
    feedMetadata,
    metadata: {
      title: overrides?.title ?? feedMetadata.title,
      badge: overrides?.badge ?? feedMetadata.icon,
      home: overrides?.home ?? feedMetadata.url,
      desc: overrides?.desc ?? feedMetadata.description,
      type: overrides?.type ?? feedMetadata.type,
    },
  }
}

/** Metadata-only snapshot shape used across the database Worker boundary. */
export type LiveCardSnapshotMetadata = Pick<FeedLoadResponse, "params" | "loadedAt"> & { result: Pick<FeedLoadResult, "feed" | "metadata"> }

export function createLiveCardSummary(
  card: Pick<LiveCard, "cardId" | "initialMetadata" | "patch">,
  { definition, snapshot, checkedAt }: Omit<LiveCardReadResult, "snapshot"> & { snapshot: LiveCardSnapshotMetadata | null },
): LiveCardSummary {
  const feed = definition ?? snapshot?.result.feed ?? null
  const summary = { cardId: card.cardId, definitionAvailable: definition !== null, feed, checkedAt, loadedAt: snapshot?.loadedAt ?? null }
  if (!feed) return summary
  const { feedMetadata } = resolveLiveCardMetadata({
    defaults: snapshot?.result.feed.metadata ?? resolveFeedMetadata(feed, card.patch.params),
    initialMetadata: card.initialMetadata,
    loaderMetadata: snapshot?.result.metadata,
  })
  return { ...summary, metadata: feedMetadata }
}
