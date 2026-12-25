import type { LiveCardViewModel, NewsItem } from "@/types/feed"
import { resolveFeedLoadMetadata } from "@newsnext/application/feed/live-cards"
import { useQueryClient } from "@tanstack/solid-query"
import { createMemo } from "solid-js"
import { getLiveCardInputKey } from "@/lib/feed/live-card-presentation"
import { isLiveCardReadResult } from "@/lib/feed/live-card-results"
import type { FeedQueryTarget } from "@/lib/feed/query-target"
import { getFeedErrorCode, getLoginUrlFromError } from "./feed-error"
import { cardResult, findFeedSnapshot, getFeedQueryOptions } from "./feed-query"
import { useLiveData } from "./use-live-data"

const EMPTY_ITEMS: NewsItem[] = []

export interface UseFeedQueryOptions {
  feed: LiveCardViewModel
  cardId?: string
  active: boolean
}
export function useFeedQuery(options: UseFeedQueryOptions) {
  const queryClient = useQueryClient()
  const target = createMemo<FeedQueryTarget>(() => {
    if (options.cardId) return { cardId: options.cardId }
    const { feedId, browserConnectionId, version, paramsValue } = options.feed
    return { feedId, browserConnectionId, version, params: paramsValue ?? {} }
  })
  const query = useLiveData(client => getFeedQueryOptions(target(), client), {
    active: () => options.active && (options.cardId !== undefined || options.feed.version > 0),
    identity: () => JSON.stringify([options.cardId ?? options.feed.feedId, options.feed.browserConnectionId]),
    inputKey: () => options.cardId && getLiveCardInputKey({
      browserConnectionId: options.feed.browserConnectionId,
      feedId: options.feed.feedId,
      patch: { params: options.feed.paramsValue },
      metadata: options.feed.cardDefaults,
    }),
  })
  const cardState = createMemo(() => cardResult(query.data))
  const response = createMemo(() => isLiveCardReadResult(query.data) ? undefined : query.data)
  const draftResult = createMemo(() => {
    const current = target()
    if (!("cardId" in current)) return response()?.result ?? findFeedSnapshot(queryClient, current)
  })
  const descriptor = createMemo(() => {
    const state = cardState()
    return state?.feed
      ? { ...options.feed, ...state.feed, metadata: state.metadata ?? {} }
      : draftResult()?.feed
  })
  return {
    get descriptor() {
      return descriptor()
    },
    get items() {
      return cardState()?.content?.items ?? draftResult()?.items ?? EMPTY_ITEMS
    },
    get fetchedAt() {
      return cardState()?.content?.fetchedAt
    },
    get hasContent() {
      const state = cardState()
      return state ? state.content !== null : draftResult() !== undefined
    },
    get isAwaitingSnapshot() {
      return options.cardId !== undefined && cardState() === undefined && !query.isError
    },
    get metadata() {
      const state = cardState()
      if (state) return state.metadata
      const result = draftResult()
      return result && resolveFeedLoadMetadata(result, options.feed.cardDefaults)
    },
    get isDefinitionMissing() {
      return cardState()?.definitionStatus === "missing"
    },
    get historyParams() {
      return cardState()?.content?.params ?? response()?.params
    },
    get historyVersion() {
      return cardState()?.content?.feedVersion ?? response()?.result.feed.version
    },
    refetch: query.refetch,
    get isFetching() {
      return query.isFetching
    },
    get isLoading() {
      const state = cardState()
      if (state) return state.content === null && state.definitionStatus !== "missing" && query.isFetching
      return query.isLoading && !draftResult()
    },
    get isError() {
      return query.isError
    },
    get errorMessage() {
      return query.error instanceof Error ? query.error.message : undefined
    },
    get errorCode() {
      return getFeedErrorCode(query.error)
    },
    get loginUrl() {
      return getLoginUrlFromError(query.error)
    },
  }
}
