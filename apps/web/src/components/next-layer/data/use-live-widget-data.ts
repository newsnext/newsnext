import type { LiveWidgetDataResult } from "@newsnext/sdk/runtime"
import type { Accessor } from "solid-js"
import { queryOptions } from "@tanstack/solid-query"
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
  const snapshotQuery = displayQuery(() => {
    const current = input()
    return {
      queryKey: ["live-widget-snapshot", ...widgetQueryKey(current)],
      queryFn: queryContext => client.liveWidgets.readSnapshot({ insightId: current.insightId, cardIds: current.cardIds, params: current.params }, { signal: queryContext.signal }),
      enabled: active(),
      networkMode: "offlineFirst",
      retry: false,
      staleTime: Infinity,
    }
  })
  const query = displayQuery(() => ({
    ...getWidgetDataQueryOptions(input()),
    enabled: active() && snapshotQuery.isFetched,
  }))
  const displayed = createMemo<{ insightId: string, data?: LiveWidgetDataResult }>((previous) => {
    const insightId = input().insightId
    const saved = snapshotQuery.data ?? undefined
    const loaded = query.data
    const current = saved && (!loaded || saved.refreshedAt > loaded.refreshedAt) ? saved : loaded
    // Keep the mounted view readable through input changes and refresh errors.
    // Data from a different Insight definition must never become its fallback.
    return { insightId, data: current ?? (previous?.insightId === insightId ? previous.data : undefined) }
  })
  return {
    get data() {
      return displayed().data
    },
    get error() {
      return query.error instanceof Error ? query.error : undefined
    },
    get isFetching() {
      return query.isFetching || (snapshotQuery.isFetching && !displayed().data)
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
    // Match Feed freshness and polling; the host only enables visible widgets.
    refetchInterval: FEED_QUERY_REFETCH_INTERVAL_MS,
    refetchIntervalInBackground: false,
    staleTime: FEED_QUERY_STALE_TIME_MS,
    retry: false,
  })
}
