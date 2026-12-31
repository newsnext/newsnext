import type { FeedLoadResponse, FeedLoadResult, LiveCardReadResult } from "@newsnext/sdk/models"
import type { QueryClient } from "@tanstack/solid-query"
import type { DraftFeedQueryTarget, FeedQueryTarget } from "@/lib/feed/query-target"
import { hashKey } from "@tanstack/solid-query"
import { actions } from "@/lib/actions"
import { loadFeed } from "@/lib/feed"
import { setLiveCardPresentation, shareLiveCardResult } from "@/lib/feed/live-card-presentation"
import { isLiveCardDefinitionMissing, isLiveCardReadResult } from "@/lib/feed/live-card-results"
import { FEED_QUERY_KEY, getFeedQueryKey } from "@/lib/feed/query-target"
import { liveDataQueryOptions } from "./use-live-data"

type Result = FeedLoadResponse | LiveCardReadResult

export function findFeedSnapshot(client: QueryClient, target: DraftFeedQueryTarget): FeedLoadResult | undefined {
  const { feedId, browserConnectionId } = target
  for (const [key, response] of client.getQueriesData<FeedLoadResponse>({ queryKey: [...FEED_QUERY_KEY, feedId, browserConnectionId] })) {
    const result = response?.content
    if (result?.feed?.id !== feedId) continue
    // Match the submitted parameters, which can differ from the normalized response.
    if (hashKey(key) === hashKey(getFeedQueryKey({ ...target, version: result.feed.version }))) return result
  }
}

export function cardResult(value: Result | undefined) {
  return isLiveCardReadResult(value) ? value : undefined
}

export function getFeedQueryOptions(target: FeedQueryTarget, queryClient: QueryClient) {
  const queryKey = getFeedQueryKey(target)
  const interval = 5 * 60_000
  if (!("cardId" in target))
    return liveDataQueryOptions<Result>(queryClient, { queryKey, interval, load: signal => loadFeed(target, signal) })

  const { cardId } = target
  return liveDataQueryOptions<Result>(queryClient, {
    queryKey,
    interval,
    paused: isLiveCardDefinitionMissing,
    needsSnapshot: current => cardResult(current)?.definitionStatus !== "available",
    readSnapshot: async (signal, current) => {
      const previous = cardResult(current)
      const saved = await actions.liveCard.readSnapshot({ cardId }, { signal, previousItems: previous?.content?.items })
      // Keep the previous input's content readable while the edited card loads.
      return saved.content || !previous?.content || saved.definitionStatus === "missing" ? saved : previous
    },
    load: (signal, current) => actions.liveCard.load({ cardId }, { signal, previousItems: cardResult(current)?.content?.items }),
    onData: (result) => {
      if (isLiveCardReadResult(result)) setLiveCardPresentation(queryClient, result)
    },
    share: (previous, incoming) => isLiveCardReadResult(incoming) ? shareLiveCardResult(cardResult(previous), incoming) : incoming,
  })
}
