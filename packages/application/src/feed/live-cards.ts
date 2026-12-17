import type { FeedLoadResult, FeedMetadata, LiveCardMetadata, LiveCardPatch } from "@newsnext/sdk/models"
import { mergeFeedParamValues } from "./params"

export function mergeLiveCardPatch(current: LiveCardPatch | undefined, patch: LiveCardPatch): LiveCardPatch {
  return { params: current?.params || patch.params ? mergeFeedParamValues(current?.params, patch.params) : undefined, metadata: current?.metadata || patch.metadata ? { ...current?.metadata, ...patch.metadata } : undefined }
}

export function resolveFeedLoadMetadata(result: Pick<FeedLoadResult, "metadata" | "defaultedFields">, cardDefaults?: FeedMetadata): FeedMetadata {
  if (!cardDefaults) return result.metadata ?? {}
  const loaded = { ...result.metadata }
  for (const key of result.defaultedFields ?? []) {
    if (cardDefaults[key] !== undefined) delete loaded[key]
  }
  return { ...cardDefaults, ...loaded }
}

/** Preserve automatic collection identity independently of personal presentation overrides. */
export function resolveLiveCardMetadata({ defaults, cardDefaults, overrides }: {
  defaults: FeedMetadata
  cardDefaults?: FeedMetadata
  overrides?: LiveCardMetadata
}): { feedMetadata: FeedMetadata, metadata: LiveCardMetadata } {
  const feedMetadata = { ...defaults, ...cardDefaults }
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
