import type { LoadedFeedDescriptor } from "@newsnext/sdk/models"
import { hashKey, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useMemo, useRef } from "react"
import { getFeedErrorCode, getLoginUrlFromError } from "./feed-login-error"
import {
  createFeedQueryTarget,
  createLiveCardQueryTarget,
  getFeedQueryKey,
  getFeedQueryOptions,
  getLiveCardSnapshotQueryKey,
  getLiveCardSnapshotQueryOptions,
} from "./feed-query"
import {
  findFeedSnapshot,
} from "./use-feed-snapshot"

export interface UseFeedQueryOptions {
  feed: LoadedFeedDescriptor
  feedId: string
  cardId?: string
  params?: Record<string, unknown>
  workerId?: string
}

export function useFeedQuery({
  feedId,
  feed,
  cardId,
  params,
  workerId,
}: UseFeedQueryOptions) {
  const queryClient = useQueryClient()
  const liveCardSnapshotQuery = useQuery({
    ...getLiveCardSnapshotQueryOptions(cardId ?? ""),
    enabled: cardId !== undefined,
  })
  const feedSnapshot = cardId
    ? undefined
    : findFeedSnapshot(queryClient, feedId, params)
  const snapshotResult = liveCardSnapshotQuery.data?.result ?? feedSnapshot?.data
  const target = useMemo(
    () => cardId
      ? createLiveCardQueryTarget(cardId)
      : createFeedQueryTarget(feedId, feed, params),
    [cardId, params, feed, feedId],
  )
  const liveCardRequestHash = useMemo(() => cardId
    ? hashKey([feedId, params ?? {}, workerId])
    : undefined, [cardId, params, feedId, workerId])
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
      void queryClient.invalidateQueries({
        exact: true,
        queryKey: getFeedQueryKey(target),
      })
    }
  }, [cardId, liveCardRequestHash, queryClient, target])
  const query = useQuery({
    ...getFeedQueryOptions(target),
    enabled: (cardId !== undefined || feed.version > 0)
      && (cardId === undefined || liveCardSnapshotQuery.isFetched),
    // Keep previous items visible across param edits; dropping to empty would flash skeletons on every keystroke.
    placeholderData: prev => prev,
  })
  useEffect(() => {
    if (!cardId || !query.data) return
    queryClient.setQueryData(getLiveCardSnapshotQueryKey(cardId), query.data)
  }, [cardId, query.data, queryClient])
  const data = query.data?.result ?? snapshotResult

  return {
    result: data,
    historyParams: query.data?.params ?? liveCardSnapshotQuery.data?.params,
    refetch: query.refetch,
    isLoading: (liveCardSnapshotQuery.isLoading || query.isLoading) && snapshotResult === undefined,
    isError: query.isError,
    errorMessage: query.error instanceof Error ? query.error.message : undefined,
    errorCode: getFeedErrorCode(query.error),
    loginUrl: getLoginUrlFromError(query.error),
  }
}
