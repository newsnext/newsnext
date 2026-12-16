import type { LiveCard } from "@newsnext/sdk/models"
import type { QueryKey } from "@tanstack/solid-query"

export function feedCatalogQueryFilter(feedIds: readonly string[], cards: readonly Pick<LiveCard, "cardId" | "feedId">[]) {
  const feeds = new Set(feedIds)
  const cardIds = new Set(cards.filter(card => feeds.has(card.feedId)).map(card => card.cardId))
  return {
    predicate: (cachedQuery: {
      queryKey: QueryKey
    }) => {
      if (cachedQuery.queryKey[0] === "card")
        return cardIds.has(String(cachedQuery.queryKey[1]))
      if (cachedQuery.queryKey[0] === "feed-definition")
        return feeds.has(String(cachedQuery.queryKey[1]))
      if (cachedQuery.queryKey[0] === "feed")
        return feeds.has(String(cachedQuery.queryKey[1]))
      return cachedQuery.queryKey[0] === "feed-catalog" || cachedQuery.queryKey[0] === "live-card-summaries" || cachedQuery.queryKey[0] === "radar"
    },
  }
}
