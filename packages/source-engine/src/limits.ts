// Definition limits: 2MB per Source, ≤1000 Feeds, qualified ID ≤200 chars,
// ≤10 request rules/Feed. Radar selectors bounded (500/100).
export const FEED_LIMITS = {
  maxBytes: 2 * 1024 * 1024,
  maxFeeds: 1000,
  maxFeedIdLength: 200,
  maxRequestRulesPerFeed: 10,
  maxRequestDomainsPerRule: 20,
  maxRequestHeadersPerRule: 5,
  maxRadarFieldSelectorLength: 500,
  maxRadarFieldAttributeLength: 100,
} as const
