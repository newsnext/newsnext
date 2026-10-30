import type { LoadedFeedDescriptor } from "@newsnext/sdk/models"
import { hashKey, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useMemo, useRef } from "react"
import { isLiveCardReadResult } from "@/lib/feed/card-results"
import { getFeedErrorCode, getLoginUrlFromError } from "./feed-login-error"
import {
  createFeedQueryTarget,
  createLiveCardQueryTarget,
  getFeedQueryKey,
  getFeedQueryOptions,
} from "./feed-query"
import {
  findFeedSnapshot,
} from "./use-feed-snapshot"

export interface UseFeedQueryOptions {
  feed: LoadedFeedDescriptor
  feedId: string
  cardId?: string
  params?: Record<string, unknown>
}

export function useFeedQuery({
  feedId,
  feed,
  cardId,
  params,
}: UseFeedQueryOptions) {
  const queryClient = useQueryClient()
  const feedSnapshot = cardId
    ? undefined
    : findFeedSnapshot(queryClient, feedId, params)
  const snapshotResult = feedSnapshot?.data
  const target = useMemo(
    () => cardId
      ? createLiveCardQueryTarget(cardId)
      : createFeedQueryTarget(feedId, feed, params),
    [cardId, params, feed, feedId],
  )
  const liveCardRequestHash = useMemo(() => cardId
    ? hashKey([feedId, params ?? {}])
    : undefined, [cardId, params, feedId])
  const previousLiveCardRequestRef = useRef<{
    hash: string
    cardId: string
  } | undefined>(undefined)
  useEffect(() => {
    if (!cardId || !liveCardRequestHash) {
      previousLiveCardRequestRef.current = undefined
      return
    }
    const previous = previousLiveCardRequestRef.current
    previousLiveCardRequestRef.current = { hash: liveCardRequestHash, cardId }
    if (previous?.cardId === cardId && previous.hash !== liveCardRequestHash) {
      const filter = { exact: true, queryKey: getFeedQueryKey(target) }
      void queryClient.cancelQueries(filter).then(() => queryClient.invalidateQueries(filter))
    }
  }, [cardId, liveCardRequestHash, queryClient, target])
  const query = useQuery({
    ...getFeedQueryOptions(target, queryClient),
    enabled: cardId !== undefined || feed.version > 0,
    // Keep previous items visible across param edits; dropping to empty would flash skeletons on every keystroke.
    placeholderData: prev => prev,
  })
  const cardState = isLiveCardReadResult(query.data) ? query.data : undefined
  const response = isLiveCardReadResult(query.data) ? query.data.snapshot : query.data
  const data = response?.result ?? snapshotResult

  return {
    result: data,
    definition: cardState?.definition,
    isDefinitionMissing: cardState?.definition === null,
    historyParams: response?.params,
    historyVersion: response?.result.feed.version,
    refetch: query.refetch,
    isLoading: (query.isLoading || (query.isFetching && cardState?.snapshot === null && cardState.definition !== null)) && snapshotResult === undefined,
    isError: query.isError,
    errorMessage: query.error instanceof Error ? query.error.message : undefined,
    errorCode: getFeedErrorCode(query.error),
    loginUrl: getLoginUrlFromError(query.error),
  }
}
