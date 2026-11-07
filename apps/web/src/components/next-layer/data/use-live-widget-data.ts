import type { LiveWidgetDataResult } from "@newsnext/sdk/runtime"
import type { Accessor } from "solid-js"
import { queryOptions, useQuery } from "@tanstack/solid-query"
import { createMemo } from "solid-js"
import { displayQuery } from "@/lib/display-query"
import { FEED_QUERY_REFETCH_INTERVAL_MS, FEED_QUERY_STALE_TIME_MS } from "@/lib/feed/query-policy"
import { createDaemonClient } from "@/lib/insight/sdk-client"

const client = createDaemonClient()
interface WidgetDataInput {
  params: Record<string, unknown>
  insightId: string
  cardIds: string[]
  dataRevision: string
}
interface WidgetDataView {
  data?: LiveWidgetDataResult
  error?: Error
  isFetching: boolean
  refetch: () => Promise<unknown>
}
// View metadata does not affect data identity. Normalize the scope so card
// ordering cannot split the cache or start duplicate requests.
function widgetQueryKey(input: WidgetDataInput): readonly unknown[] {
  return [input.insightId, [...input.cardIds].sort(), input.dataRevision, input.params]
}
export function useLiveWidgetData(input: Accessor<WidgetDataInput>, active: Accessor<boolean>): WidgetDataView {
  const snapshotQuery = displayQuery(useQuery(() => ({
    queryKey: ["live-widget-snapshot", ...widgetQueryKey(input())],
    queryFn: queryContext => client.liveWidgets.readSnapshot({ insightId: input().insightId, cardIds: input().cardIds, params: input().params }, { signal: queryContext.signal }),
    enabled: active(),
    networkMode: "offlineFirst",
    retry: false,
    staleTime: Infinity,
  })))
  const query = displayQuery(useQuery(() => ({
    ...getWidgetDataQueryOptions(input()),
    enabled: active() && snapshotQuery.isFetched,
  })))
  const data = createMemo(() => query.isPlaceholderData
    ? snapshotQuery.data ?? query.data
    : query.data ?? snapshotQuery.data ?? undefined)
  return {
    get data() {
      return data()
    },
    get error() {
      return query.error instanceof Error ? query.error : undefined
    },
    get isFetching() {
      return query.isFetching || (snapshotQuery.isFetching && !data())
    },
    get refetch() {
      return query.refetch
    },
  }
}
export function getWidgetDataQueryOptions(input: WidgetDataInput) {
  return queryOptions({
    queryKey: ["live-widget", ...widgetQueryKey(input)],
    queryFn: queryContext => client.liveWidgets.data({ insightId: input.insightId, cardIds: input.cardIds, params: input.params }, { signal: queryContext.signal }),
    networkMode: "offlineFirst",
    // A failed background refresh keeps the last successful data on screen.
    placeholderData: previous => previous,
    // Match Feed freshness and polling; the host only enables visible widgets.
    refetchInterval: FEED_QUERY_REFETCH_INTERVAL_MS,
    refetchIntervalInBackground: false,
    staleTime: FEED_QUERY_STALE_TIME_MS,
    retry: false,
  })
}
