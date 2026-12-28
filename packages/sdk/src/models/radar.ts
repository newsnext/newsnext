import type { FeedDescriptor } from "./feed.js"
import type { LiveCardDefaults } from "./live-card.js"

export interface RadarSuggestion {
  id: string
  ruleId: string
  feedId: string
  kind?: "rss"
  patch: { params?: Record<string, unknown>, metadata?: LiveCardDefaults }
}

export interface ResolvedRadarSuggestion extends RadarSuggestion {
  /** Saved browser connection for extension requests. Omit to follow the default. */
  browserConnectionId?: string
  feed: FeedDescriptor
}
