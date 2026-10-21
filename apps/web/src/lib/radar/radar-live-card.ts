import type { ResolvedRadarSuggestion } from "./matcher"
import type { LiveCard, LiveCardPatch } from "@/lib/source/live-cards"
import type { LiveCardViewModel } from "@/typings/source"
import { isEqual } from "es-toolkit"
import { applyLiveCardPatch, mergeLiveCardPatch } from "@/lib/source/live-cards"

export function createRadarLiveCardInput(
  suggestion: ResolvedRadarSuggestion,
  draftPatch: LiveCardPatch = {},
): Pick<LiveCard, "sourceId" | "initialMetadata" | "patch"> {
  const patch = mergeLiveCardPatch({ params: suggestion.patch.params }, draftPatch)
  return {
    sourceId: suggestion.sourceId,
    initialMetadata: isEqual(suggestion.patch.params ?? {}, patch.params ?? {}) ? suggestion.patch.metadata : undefined,
    patch,
  }
}

export function createRadarLiveCard(
  suggestion: ResolvedRadarSuggestion,
  draftPatch?: LiveCardPatch,
): LiveCardViewModel {
  const { source } = suggestion
  const input = createRadarLiveCardInput(suggestion, draftPatch)

  return applyLiveCardPatch({
    ...source,
    id: `tmp:radar:${suggestion.id}`,
    sourceId: suggestion.sourceId,
    boardId: null,
    initialMetadata: input.initialMetadata,
  }, input.patch)
}
