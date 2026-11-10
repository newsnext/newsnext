import type { LiveCardViewModel } from "@/types/feed"
import { hashKey, useQueryClient } from "@tanstack/solid-query"
import { createEffect, createMemo, deep, snapshot } from "solid-js"
import { displayQuery } from "@/lib/display-query"
import { isLiveCardReadResult } from "@/lib/feed/live-card-results"
import { getFeedErrorCode, getLoginUrlFromError } from "./feed-login-error"
import { createFeedQueryTarget, createLiveCardQueryTarget, getFeedQueryKey, getFeedQueryOptions } from "./feed-query"
import { findFeedSnapshot } from "./use-feed-snapshot"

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
    ? createLiveCardQueryTarget(options.cardId)
    : createFeedQueryTarget(options.feed.feedId, options.feed, options.feed.paramsValue))
  const liveCardRequestHash = createMemo(() => options.cardId
    ? hashKey([options.feed.feedId, options.feed.paramsValue ?? {}, options.feed.initialMetadata])
    : undefined)
  const previousLiveCardRequestRef = { current: undefined as {
    hash: string
    cardId: string
  } | undefined }
  createEffect(() => [options.cardId, liveCardRequestHash(), queryClient, snapshot(deep(target()))] as const, ([currentCardId, currentLiveCardRequestHash, currentQueryClient, currentTarget]) => {
    if (!currentCardId || !currentLiveCardRequestHash) {
      previousLiveCardRequestRef.current = undefined
      return
    }
    const previous = previousLiveCardRequestRef.current
    previousLiveCardRequestRef.current = { hash: currentLiveCardRequestHash, cardId: currentCardId }
    if (previous?.cardId === currentCardId && previous.hash !== currentLiveCardRequestHash) {
      const filter = { exact: true, queryKey: getFeedQueryKey(currentTarget) }
      void currentQueryClient.cancelQueries(filter).then(() => currentQueryClient.invalidateQueries(filter))
    }
  })
  const query = displayQuery(() => ({
    ...getFeedQueryOptions(target(), queryClient),
    enabled: options.active && (options.cardId !== undefined || options.feed.version > 0),
    // Keep previous items visible across param edits; dropping to empty would flash skeletons on every keystroke.
    placeholderData: prev => prev,
  }))
  const cardState = createMemo(() => isLiveCardReadResult(query.data) ? query.data : undefined)
  const response = createMemo(() => isLiveCardReadResult(query.data) ? query.data.snapshot : query.data)
  const data = createMemo(() => response()?.result ?? snapshotResult())
  return {
    get result() {
      return data()
    },
    get definition() {
      return cardState()?.definition
    },
    get metadata() {
      return cardState()?.metadata
    },
    get isDefinitionMissing() {
      return cardState()?.definition === null
    },
    get historyParams() {
      return response()?.params
    },
    get historyVersion() {
      return response()?.result.feed.version
    },
    get refetch() {
      return query.refetch
    },
    get isLoading() {
      return (query.isLoading || (query.isFetching && cardState()?.snapshot === null && cardState()!.definition !== null)) && snapshotResult() === undefined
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
