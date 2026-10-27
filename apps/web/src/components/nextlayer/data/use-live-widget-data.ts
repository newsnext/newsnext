import type { LiveWidgetDataResult } from "@newsnext/sdk/runtime"
import { queryOptions, useQuery } from "@tanstack/react-query"
import { createDaemonClient } from "@/lib/sdk"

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

export function useLiveWidgetData(input: WidgetDataInput, active: boolean): WidgetDataView {
  const snapshotQuery = useQuery({
    queryKey: ["live-widget-snapshot", ...widgetQueryKey(input)],
    queryFn: ({ signal }) => client.liveWidgets.readSnapshot(
      { insightId: input.insightId, cardIds: input.cardIds, params: input.params },
      { signal },
    ),
    enabled: active,
    networkMode: "offlineFirst",
    retry: false,
    staleTime: Infinity,
  })
  const query = useQuery({
    ...getWidgetDataQueryOptions(input),
    enabled: active && snapshotQuery.isFetched,
  })
  const data = query.isPlaceholderData
    ? snapshotQuery.data ?? query.data
    : query.data ?? snapshotQuery.data ?? undefined
  return {
    data,
    error: query.error instanceof Error ? query.error : undefined,
    isFetching: query.isFetching || (snapshotQuery.isFetching && !data),
    refetch: query.refetch,
  }
}

export function getWidgetDataQueryOptions(input: WidgetDataInput) {
  return queryOptions({
    queryKey: ["live-widget", ...widgetQueryKey(input)],
    queryFn: ({ signal }) => client.liveWidgets.data(
      { insightId: input.insightId, cardIds: input.cardIds, params: input.params },
      { signal },
    ),
    networkMode: "offlineFirst",
    // A failed background refresh keeps the last successful data on screen.
    placeholderData: previous => previous,
    // Visibility reactivation and window focus revalidate; the daemon enforces
    // the shared 60-second request protection window. Never poll on a timer.
    staleTime: 0,
    retry: false,
  })
}
