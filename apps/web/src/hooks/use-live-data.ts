import type { QueryClient, QueryFunctionContext, QueryKey } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { hashKey, queryOptions, useQueryClient } from "@tanstack/solid-query"
import { createEffect, createMemo } from "solid-js"
import { displayQuery } from "@/lib/display-query"

type Trigger = "visible" | "manual" | "snapshot"

interface LiveDataSource<T> {
  queryKey: QueryKey
  interval: number | false
  readSnapshot?: (signal: AbortSignal, current: T | undefined) => Promise<T>
  load: (signal: AbortSignal, current: T | undefined, trigger: "visible" | "manual") => Promise<T>
  paused?: (current: T | undefined) => boolean
  needsSnapshot?: (current: T) => boolean
  snapshotKey?: QueryKey
  share?: (previous: T | undefined, incoming: T) => T
  onData?: (data: T) => void
}

// A shorter visible interval must also shorten the freshness window on re-entry.
const MAX_STALE_TIME_MS = 70_000

// A rule edit changes the presentation of a saved card, not its collection.
// Use its existing query so snapshot reads, cancellation and pushes stay ordered.
const reproject = new WeakSet<object>()
export async function refreshNewsQueries(client: QueryClient) {
  const filter = {
    predicate: ({ queryKey }: { queryKey: QueryKey }) => ["card", "feed", "live-widget", "live-widget-snapshot"].includes(String(queryKey[0])),
  }
  await client.cancelQueries(filter)
  for (const query of client.getQueryCache().findAll(filter)) {
    if (!query.getObserversCount())
      client.getQueryCache().remove(query)
    else if (query.queryKey[0] === "card" && query.state.data)
      reproject.add(query)
  }
  await client.invalidateQueries(filter, { cancelRefetch: false })
}

export function liveDataQueryOptions<T>(client: QueryClient, source: LiveDataSource<T>) {
  const { queryKey, interval, readSnapshot, paused, snapshotKey, share } = source
  const staleTime = interval === false ? Infinity : Math.min(MAX_STALE_TIME_MS, interval)
  // Snapshot reads update the observed query. Preserve the last execution
  // time in the passive cache so remounts and notifications cannot renew it.
  const remaining = (duration: number, at: number) => {
    const executedAt = snapshotKey && client.getQueryState(snapshotKey)?.dataUpdatedAt
    return executedAt ? Math.max(0, duration - Math.max(0, at - executedAt)) : duration
  }
  const queryFn = async ({ signal }: QueryFunctionContext, trigger: Trigger = "visible"): Promise<T> => {
    signal.throwIfAborted()
    const query = client.getQueryCache().get<T>(hashKey(queryKey))
    const state = query?.state
    let current = state?.data
    const fresh = !!snapshotKey && state?.data !== undefined && !state.isInvalidated
      && Date.now() - state.dataUpdatedAt < remaining(staleTime, state.dataUpdatedAt)
    const projection = query && state?.isInvalidated && reproject.delete(query)
    const snapshotOnly = trigger === "snapshot" || (trigger === "visible" && (projection || interval === false || fresh))
    const accept = (incoming: T, phase: "snapshot" | "load") => {
      signal.throwIfAborted()
      // Compare against the cache at completion, including pushes received in flight.
      let value = share ? share(client.getQueryData<T>(queryKey), incoming) : incoming
      if (snapshotKey) {
        const previous = client.getQueryState<T>(snapshotKey)
        if (share) value = share(previous?.data, value)
        // An older notification from another placement cannot resolve a failed refresh.
        if (snapshotOnly && state?.error && value === state.data && incoming !== value)
          throw state.error
        const updatedAt = phase === "snapshot" ? previous?.dataUpdatedAt ?? state?.dataUpdatedAt ?? 0 : undefined
        if (value != null) value = client.setQueryData<T>(snapshotKey, value, { updatedAt }) ?? value
      }
      source.onData?.(value)
      return value
    }
    const hydrate = current === undefined || state?.isInvalidated || source.needsSnapshot?.(current)
    if (readSnapshot && (snapshotOnly || hydrate)) {
      const saved = await readSnapshot(signal, current).catch((error) => {
        signal.throwIfAborted()
        if (snapshotOnly || paused?.(current)) throw error
        // A failed disk read must not block a live request.
        return undefined
      })
      if (saved !== undefined) {
        current = accept(saved, "snapshot")
        if (snapshotOnly || paused?.(current)) return current
        // Make the snapshot visible without granting it a fresh execution's lifetime.
        if (current != null && current !== client.getQueryData(queryKey))
          client.setQueryData(queryKey, current, { updatedAt: state?.dataUpdatedAt ?? 0 })
      }
    }
    signal.throwIfAborted()
    const result = await source.load(signal, current, trigger === "manual" ? "manual" : "visible")
    return accept(result, "load")
  }
  const options = queryOptions<T>({
    queryKey,
    queryFn,
    networkMode: "offlineFirst",
    retry: false,
    staleTime: query => remaining(staleTime, query.state.dataUpdatedAt),
    refetchInterval: interval === false
      ? false
      : ({ state }) => {
          if (paused?.(state.data)) return false
          if (state.status !== "success" || state.fetchStatus !== "idle") return interval
          return Math.max(1, remaining(interval, Date.now()))
        },
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: query => !paused?.(query.state.data),
    refetchOnReconnect: query => !paused?.(query.state.data),
    refetchOnMount: query => snapshotKey ? "always" : query.state.isInvalidated || !paused?.(query.state.data),
    structuralSharing: share ? (previous, incoming) => share(previous as T | undefined, incoming as T) : true,
  })
  return { ...options, queryFn, snapshotKey }
}

interface LiveDataView {
  active: Accessor<boolean>
  identity: Accessor<string>
  inputKey?: Accessor<string | undefined>
}

export function useLiveData<T>(options: (client: QueryClient) => ReturnType<typeof liveDataQueryOptions<T>>, { active, identity, inputKey }: LiveDataView) {
  const client = useQueryClient()
  const config = createMemo(() => options(client))
  let trigger: Trigger = "visible"
  const query = displayQuery(() => {
    const { queryFn, snapshotKey: _snapshotKey, ...current } = config()
    return {
      ...current,
      enabled: active(),
      queryFn: context => queryFn(context, trigger),
    }
  })
  // A saved card edit or a change to the visible trigger can change the
  // request without changing its cache key. Finish cancelling before reloading.
  createEffect(() => ({
    queryKey: config().queryKey,
    input: inputKey?.(),
    visible: config().refetchInterval !== false,
  }), (next, previous) => {
    if (!previous || (previous.input === next.input && previous.visible === next.visible)) return
    if (hashKey(previous.queryKey) !== hashKey(next.queryKey)) return
    const filter = { queryKey: next.queryKey, exact: true }
    void client.cancelQueries(filter).then(() => client.invalidateQueries(filter, { cancelRefetch: false }))
  })
  const current = createMemo(() => {
    const { snapshotKey } = config()
    return query.data ?? (snapshotKey ? client.getQueryData<T>(snapshotKey) : undefined)
  })
  // Only committed content can be a fallback. A new mount may initially read
  // the old input while a pending parameter change is settling.
  let retained: { id: string, data: NonNullable<T> } | undefined
  createEffect(() => ({ id: identity(), data: current() }), ({ id, data }) => {
    if (data != null) retained = { id, data }
    else if (retained?.id !== id) retained = undefined
  })
  function data() {
    return current() ?? (identity() === retained?.id ? retained.data : undefined)
  }
  const loading = () => data() == null && (query.isPending || query.isFetching)
  function refetch(reason: Trigger) {
    // QueryObserver starts an offlineFirst request synchronously. Capture the
    // cause for this call only, leaving future focus and timer refreshes alone.
    trigger = reason
    try {
      return query.refetch({ cancelRefetch: false })
    } finally {
      trigger = "visible"
    }
  }
  return {
    get data() {
      return data()
    },
    get error() {
      return query.error
    },
    get isError() {
      return query.isError
    },
    get isLoading() {
      return loading()
    },
    get isFetching() {
      return query.isFetching || (active() && loading())
    },
    refetch: () => active() ? refetch("manual") : Promise.resolve(),
    async refreshSnapshot() {
      const { queryKey } = config()
      const target = client.getQueryCache().get(hashKey(queryKey))
      if (!target) return
      // Let a shared request settle first. Concurrent listeners then join a
      // single snapshot read without cancelling or repeating the execution.
      const pending = target.state.fetchStatus === "idle" ? undefined : target.promise
      await pending?.catch(() => undefined)
      if (!target.isActive()) target.invalidate()
      else if (active() && target.queryHash === hashKey(config().queryKey)) await refetch("snapshot")
    },
  }
}
