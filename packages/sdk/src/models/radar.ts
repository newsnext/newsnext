import type { FeedDescriptor, FeedMetadata } from "./feed.js"

export interface RadarSuggestion {
  id: string
  ruleId: string
  feedId: string
  kind?: "rss"
  patch: { params?: Record<string, unknown>, metadata?: FeedMetadata }
}

export interface ResolvedRadarSuggestion extends RadarSuggestion {
  /** Saved browser connection for extension requests. Omit to follow the default. */
  browserConnectionId?: string
  feed: FeedDescriptor
}
