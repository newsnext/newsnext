import type { ResolvedRadarSuggestion } from "@newsnext/application/radar/matcher"
import type { LiveCard, LiveCardPatch } from "@/lib/feed/live-cards"
import type { LiveCardViewModel } from "@/types/feed"
import { resolveFeedMetadata } from "@newsnext/source-engine/feed/metadata"
import { isEqual } from "es-toolkit"
import { applyLiveCardPatch, mergeLiveCardPatch } from "@/lib/feed/live-cards"

export function createRadarLiveCardInput(suggestion: ResolvedRadarSuggestion, draftPatch: LiveCardPatch = {}): Pick<LiveCard, "feedId" | "initialMetadata" | "patch"> {
  const patch = mergeLiveCardPatch({ params: suggestion.patch.params }, draftPatch)
  return {
    feedId: suggestion.feedId,
    initialMetadata: isEqual(suggestion.patch.params ?? {}, patch.params ?? {}) ? suggestion.patch.metadata : undefined,
    patch,
  }
}
export function createRadarLiveCard(suggestion: ResolvedRadarSuggestion, draftPatch?: LiveCardPatch): LiveCardViewModel {
  const input = createRadarLiveCardInput(suggestion, draftPatch)
  return applyLiveCardPatch({
    ...suggestion.feed,
    metadata: resolveFeedMetadata(suggestion.feed, input.patch.params),
    id: `tmp:radar:${suggestion.id}`,
    feedId: suggestion.feedId,
    boardId: null,
    initialMetadata: input.initialMetadata,
  }, input.patch)
}
