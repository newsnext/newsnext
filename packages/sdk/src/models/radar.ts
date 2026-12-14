import type { FeedDescriptor, FeedMetadata } from "./feed.js"

export interface RadarSuggestion {
  id: string
  ruleId: string
  feedId: string
  kind?: "rss"
  patch: { params?: Record<string, unknown>, metadata?: FeedMetadata }
}

export interface ResolvedRadarSuggestion extends RadarSuggestion {
  feed: FeedDescriptor
}
