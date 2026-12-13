import type { WidgetTriggers } from "@newsnext/sdk/models"
import type { WidgetDataResult } from "@newsnext/sdk/runtime"
import type { Accessor } from "solid-js"
import { widgetVisibleInterval } from "@newsnext/sdk/models"
import { queryOptions, useQueryClient } from "@tanstack/solid-query"
import { createEffect, createMemo, deep } from "solid-js"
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
// Displayed results survive executable revisions. Scope and parameter changes
// still have independent snapshots; execution reuse remains revision-specific.
function widgetSnapshotKey(input: WidgetDataInput): readonly unknown[] {
  return ["live-widget-snapshot", input.widgetId, [...input.cardIds].sort(), input.params]
}
// Snapshot status can change without changing the timestamp of the last successful run.
function newestWidgetData(loaded: WidgetDataResult | null | undefined, snapshot: WidgetDataResult | null | undefined): WidgetDataResult | undefined {
  return snapshot && (!loaded || snapshot.refreshedAt >= loaded.refreshedAt) ? snapshot : loaded ?? undefined
}
export function useWidgetData(input: Accessor<WidgetDataInput>, active: Accessor<boolean>): WidgetDataView {
  const queryClient = useQueryClient()
  useDaemonEvent("widget.changed", ({ widgetId }) => {
    if (widgetId === input().widgetId)
      void queryClient.invalidateQueries({ queryKey: widgetSnapshotKey(input()), exact: true })
  })
  const snapshotQuery = displayQuery(() => {
    const current = input()
    const queryKey = widgetSnapshotKey(current)
    return {
      queryKey,
      queryFn: async (queryContext) => {
        const saved = await client.widgets.readSnapshot({ widgetId: current.widgetId, cardIds: current.cardIds, params: current.params }, { signal: queryContext.signal })
        // A delayed or missing disk snapshot must not erase a newer successful
        // execution that arrived while this request was in flight.
        return newestWidgetData(queryClient.getQueryData<WidgetDataResult>(queryKey), saved) ?? null
      },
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
  createEffect(() => ({ widgetId: input().widgetId, revision: input().dataRevision, queryKey: widgetSnapshotKey(input()) }), (current, previous) => {
    if (previous && previous.widgetId === current.widgetId && previous.revision !== current.revision)
      void queryClient.invalidateQueries({ queryKey: current.queryKey, exact: true })
  })
  createEffect(() => ({ queryKey: widgetSnapshotKey(input()), loaded: deep(query.data) }), ({ queryKey, loaded }) => {
    if (loaded)
      queryClient.setQueryData<WidgetDataResult | null>(queryKey, saved => newestWidgetData(loaded, saved))
  })
  const displayed = createMemo<{ widgetId: string, data?: WidgetDataResult }>((previous) => {
    const widgetId = input().widgetId
    const saved = snapshotQuery.data ?? undefined
    const loaded = query.data
    const current = newestWidgetData(loaded, saved)
    // Keep the mounted view readable through input changes and refresh errors.
    // Data from a different Widget definition must never become its fallback.
    return { widgetId, data: current ?? (previous?.widgetId === widgetId ? previous.data : undefined) }
  })
  return {
    get data() {
      return displayed().data
    },
    get error() {
      // A successful background run supersedes an earlier manual error.
      const recovered = snapshotQuery.dataUpdatedAt > query.errorUpdatedAt
        && (snapshotQuery.data?.refreshedAt ?? 0) > (query.data?.refreshedAt ?? 0)
      const error = (!recovered && query.error) || (query.data ? undefined : snapshotQuery.error)
      return error instanceof Error ? error : undefined
    },
    get isFetching() {
      return query.isFetching || (active() && !displayed().data && (snapshotQuery.isPending || snapshotQuery.isFetching))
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
