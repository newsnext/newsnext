import type { FeedMetadata, LiveCardMetadata, LiveCardPatch } from "@newsnext/sdk/models"
import { FEED_METADATA_KEYS } from "@newsnext/sdk/models"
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
