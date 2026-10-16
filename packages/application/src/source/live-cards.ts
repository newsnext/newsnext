import type { LiveCardPatch } from "@newsnext/sdk/models"
import { mergeSourceParamValues } from "./params"

export function mergeLiveCardPatch(current: LiveCardPatch | undefined, patch: LiveCardPatch): LiveCardPatch {
  return { params: current?.params || patch.params ? mergeSourceParamValues(current?.params, patch.params) : undefined, metadata: current?.metadata || patch.metadata ? { ...current?.metadata, ...patch.metadata } : undefined }
}
