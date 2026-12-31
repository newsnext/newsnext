import type { ResolvedRadarSuggestion } from "@newsnext/sdk/models"
import type { LiveCard, LiveCardPatch } from "@/lib/feed/live-cards"
import type { LiveCardViewModel } from "@/types/feed"
import { resolveFeedMetadata } from "@newsnext/source-engine/feed/metadata"
import { isEqual } from "es-toolkit"
import { applyLiveCardPatch, mergeLiveCardPatch } from "@/lib/feed/live-cards"

export function createRadarLiveCardInput(suggestion: ResolvedRadarSuggestion, draftPatch: LiveCardPatch = {}): Pick<LiveCard, "browserConnectionId" | "feedId" | "defaultMetadata" | "metadata" | "params"> {
  const patch = mergeLiveCardPatch({ params: suggestion.patch.params }, draftPatch)
  return {
    feedId: suggestion.feedId,
    browserConnectionId: suggestion.browserConnectionId,
    ...(suggestion.patch.metadata && isEqual(suggestion.patch.params ?? {}, patch.params ?? {}) ? { defaultMetadata: suggestion.patch.metadata } : {}),
    ...patch,
  }
}
export function createRadarLiveCard(suggestion: ResolvedRadarSuggestion, draftPatch?: LiveCardPatch): LiveCardViewModel {
  const input = createRadarLiveCardInput(suggestion, draftPatch)
  return applyLiveCardPatch({
    ...suggestion.feed,
    metadata: resolveFeedMetadata(suggestion.feed, input.params),
    id: `tmp:radar:${suggestion.id}`,
    feedId: suggestion.feedId,
    browserConnectionId: suggestion.browserConnectionId,
    boardId: null,
    cardDefaults: input.defaultMetadata,
  }, input)
}
