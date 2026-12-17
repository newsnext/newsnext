import type { LiveCardViewModel, NewsItem } from "@/types/feed"
import { resolveFeedLoadMetadata } from "@newsnext/application/feed/live-cards"
import { useQueryClient } from "@tanstack/solid-query"
import { createEffect, createMemo } from "solid-js"
import { displayQuery } from "@/lib/display-query"
import { getLiveCardInputKey } from "@/lib/feed/live-card-presentation"
import { isLiveCardReadResult } from "@/lib/feed/live-card-results"
import { createFeedQueryTarget, getFeedQueryKey } from "@/lib/feed/query-target"
import { getFeedErrorCode, getLoginUrlFromError } from "./feed-error"
import { getFeedQueryOptions } from "./feed-query"
import { findFeedSnapshot } from "./use-feed-snapshot"

const EMPTY_ITEMS: NewsItem[] = []

export interface UseFeedQueryOptions {
  feed: LiveCardViewModel
  cardId?: string
  active: boolean
}
export function useFeedQuery(options: UseFeedQueryOptions) {
  const queryClient = useQueryClient()
  const feedSnapshot = createMemo(() => options.cardId
    ? undefined
    : findFeedSnapshot(queryClient, options.feed.feedId, options.feed.paramsValue))
  const snapshotResult = createMemo(() => feedSnapshot()?.data)
  const target = createMemo(() => options.cardId
    ? { cardId: options.cardId }
    : createFeedQueryTarget(options.feed.feedId, options.feed, options.feed.paramsValue))
  let previousInput: { cardId: string, key: string } | undefined
  createEffect(() => ({
    cardId: options.cardId,
    key: getLiveCardInputKey({ feedId: options.feed.feedId, patch: { params: options.feed.paramsValue }, metadata: options.feed.cardDefaults }),
  }), ({ cardId, key }) => {
    if (cardId && previousInput?.cardId === cardId && previousInput.key !== key) {
      const filter = { exact: true, queryKey: getFeedQueryKey({ cardId }) }
      void queryClient.cancelQueries(filter).then(() => queryClient.invalidateQueries(filter))
    }
    previousInput = cardId ? { cardId, key } : undefined
  })
  const query = displayQuery(() => ({
    ...getFeedQueryOptions(target(), queryClient),
    enabled: options.active && (options.cardId !== undefined || options.feed.version > 0),
    // Keep previous items visible across param edits; dropping to empty would flash skeletons on every keystroke.
    placeholderData: prev => prev,
  }))
  const cardState = createMemo(() => isLiveCardReadResult(query.data) ? query.data : undefined)
  const response = createMemo(() => isLiveCardReadResult(query.data) ? undefined : query.data)
  const draftResult = createMemo(() => response()?.result ?? snapshotResult())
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
    get refetch() {
      return query.refetch
    },
    get isLoading() {
      return (query.isLoading || (query.isFetching && cardState()?.content === null && cardState()!.definitionStatus !== "missing")) && snapshotResult() === undefined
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
