import type { LiveCardPatch } from "@newsnext/sdk/models"
import { mergeFeedParamValues } from "./params"

export function mergeLiveCardPatch(current: LiveCardPatch | undefined, patch: LiveCardPatch): LiveCardPatch {
  return { params: current?.params || patch.params ? mergeFeedParamValues(current?.params, patch.params) : undefined, metadata: current?.metadata || patch.metadata ? { ...current?.metadata, ...patch.metadata } : undefined }
}
