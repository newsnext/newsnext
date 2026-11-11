import type { WidgetTriggers } from "@newsnext/sdk/models"
import type { WidgetDataResult } from "@newsnext/sdk/runtime"
import type { Accessor } from "solid-js"
import { widgetVisibleInterval } from "@newsnext/sdk/models"
import { queryOptions, useQueryClient } from "@tanstack/solid-query"
import { createMemo } from "solid-js"
import { useDaemonEvent } from "@/hooks/use-daemon-event"
import { displayQuery } from "@/lib/display-query"
import { FEED_QUERY_STALE_TIME_MS } from "@/lib/feed/query-policy"
import { createDaemonClient } from "@/lib/widget/sdk-client"

const client = createDaemonClient()
interface WidgetDataInput {
  params: Record<string, unknown>
  widgetId: string
  cardIds: string[]
  dataRevision: string
  on?: WidgetTriggers
}
interface WidgetDataView {
  data?: WidgetDataResult
  error?: Error
  isFetching: boolean
  refetch: () => Promise<unknown>
}
// View metadata does not affect data identity. Normalize the scope so card
// ordering cannot split the cache or start duplicate requests.
function widgetQueryKey(input: WidgetDataInput): readonly unknown[] {
  return [input.widgetId, [...input.cardIds].sort(), input.dataRevision, input.params]
}
export function useWidgetData(input: Accessor<WidgetDataInput>, active: Accessor<boolean>): WidgetDataView {
  const queryClient = useQueryClient()
  useDaemonEvent("widget.changed", ({ widgetId }) => {
    if (widgetId === input().widgetId)
      void queryClient.invalidateQueries({ queryKey: ["live-widget-snapshot", ...widgetQueryKey(input())] })
  })
  const snapshotQuery = displayQuery(() => {
    const current = input()
    return {
      queryKey: ["live-widget-snapshot", ...widgetQueryKey(current)],
      queryFn: queryContext => client.widgets.readSnapshot({ widgetId: current.widgetId, cardIds: current.cardIds, params: current.params }, { signal: queryContext.signal }),
      enabled: active(),
      networkMode: "offlineFirst",
      retry: false,
      staleTime: Infinity,
      refetchOnMount: "always",
    }
  })
  const query = displayQuery(() => ({
    ...getWidgetDataQueryOptions(input()),
    enabled: active() && snapshotQuery.isFetched && widgetVisibleInterval(input().on) !== false,
  }))
  const displayed = createMemo<{ widgetId: string, data?: WidgetDataResult }>((previous) => {
    const widgetId = input().widgetId
    const saved = snapshotQuery.data ?? undefined
    const loaded = query.data
    const current = saved && (!loaded || saved.refreshedAt > loaded.refreshedAt) ? saved : loaded
    // Keep the mounted view readable through input changes and refresh errors.
    // Data from a different Widget definition must never become its fallback.
    return { widgetId, data: current ?? (previous?.widgetId === widgetId ? previous.data : undefined) }
  })
  return {
    get data() {
      return displayed().data
    },
    get error() {
      const error = query.error ?? (query.data ? undefined : snapshotQuery.error)
      return error instanceof Error ? error : undefined
    },
    get isFetching() {
      return query.isFetching || (snapshotQuery.isFetching && !displayed().data)
    },
    refetch: async () => {
      const current = input()
      const options = getWidgetDataQueryOptions(current)
      const result = await queryClient.fetchQuery({
        ...options,
        queryFn: ({ signal }) => client.widgets.data({ widgetId: current.widgetId, cardIds: current.cardIds, params: current.params, trigger: "manual" }, { signal }),
        staleTime: 0,
      }).catch(() => undefined)
      return result
    },
  }
}
export function getWidgetDataQueryOptions(input: WidgetDataInput) {
  return queryOptions({
    queryKey: ["live-widget", ...widgetQueryKey(input)],
    queryFn: queryContext => client.widgets.data({ widgetId: input.widgetId, cardIds: input.cardIds, params: input.params, trigger: "visible" }, { signal: queryContext.signal }),
    networkMode: "offlineFirst",
    // Only a declared visible trigger may execute data from the view lifecycle.
    refetchInterval: widgetVisibleInterval(input.on),
    refetchIntervalInBackground: false,
    staleTime: Math.min(FEED_QUERY_STALE_TIME_MS, widgetVisibleInterval(input.on) || FEED_QUERY_STALE_TIME_MS),
    retry: false,
  })
}
