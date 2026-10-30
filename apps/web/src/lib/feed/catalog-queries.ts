import type { LiveCard } from "@newsnext/sdk/models"
import type { QueryKey } from "@tanstack/react-query"

export function feedCatalogQueryFilter(feedIds: readonly string[], cards: readonly Pick<LiveCard, "cardId" | "feedId">[]) {
  const feeds = new Set(feedIds)
  const cardIds = new Set(cards.filter(card => feeds.has(card.feedId)).map(card => card.cardId))
  return { predicate: ({ queryKey }: { queryKey: QueryKey }) => {
    if (queryKey[0] === "card") return cardIds.has(String(queryKey[1]))
    if (queryKey[0] === "feed") return feeds.has(String(queryKey[1]))
    return queryKey[0] === "feed-catalog" || queryKey[0] === "radar"
  } }
}
