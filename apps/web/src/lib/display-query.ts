import type { DefaultError, QueryKey, QueryObserverResult, UseQueryOptions } from "@tanstack/solid-query"
import { QueryObserver, useQueryClient } from "@tanstack/solid-query"
import { createEffect, createMemo, createSignal, createStore, onSettled, untrack } from "solid-js"

/**
 * Panels own explicit loading, retained content and error UI. Consume TanStack's
 * synchronous observer result so an async data read cannot suspend the Board or
 * throw through previously displayed content. QueryObserver owns all request,
 * cache, retry, focus and polling policy.
 */
export function displayQuery<TQueryFnData, TError = DefaultError, TData = TQueryFnData, TQueryKey extends QueryKey = QueryKey>(options: UseQueryOptions<TQueryFnData, TError, TData, TQueryKey>): QueryObserverResult<TData, TError> {
  const client = useQueryClient()
  const resolved = createMemo(() => client.defaultQueryOptions(options()))
  const requestedHash = createMemo(() => resolved().queryHash)
  const observer = untrack(() => new QueryObserver<TQueryFnData, TError, TData, TQueryFnData, TQueryKey>(client, resolved()))
  const [result, setResult] = createStore(untrack(() => observer.getCurrentResult()))
  const [observedHash, setObservedHash] = createSignal(untrack(() => observer.getCurrentQuery().queryHash))
  const update = (current: QueryObserverResult<TData, TError>) => {
    setObservedHash(observer.getCurrentQuery().queryHash)
    setResult(() => current)
  }
  createEffect(resolved, (current) => {
    const previousQuery = observer.getCurrentQuery()
    const wasEnabled = observer.getCurrentResult().isEnabled
    observer.setOptions(current)
    if (wasEnabled && (previousQuery !== observer.getCurrentQuery() || !observer.getCurrentResult().isEnabled) && !previousQuery.isActive())
      void client.cancelQueries({ queryKey: previousQuery.queryKey, exact: true })
    update(observer.getCurrentResult())
  })
  onSettled(() => {
    const unsubscribe = observer.subscribe(update)
    update(observer.getCurrentResult())
    return () => {
      const query = observer.getCurrentQuery()
      unsubscribe()
      if (!query.isActive())
        void client.cancelQueries({ queryKey: query.queryKey, exact: true })
    }
  })
  return new Proxy(result, {
    get(target, key, receiver) {
      // Effects apply options after derived reads. Never label the previous
      // request's result or completion as belonging to the new query key.
      if (observedHash() !== requestedHash()) {
        if (key === "data") return undefined
        if (key === "error") return null
        if (key === "status") return "pending"
        if (key === "fetchStatus") return "idle"
        if (key === "isPending") return true
        if (typeof key === "string" && key.startsWith("is")) return false
      }
      return Reflect.get(target, key, receiver)
    },
  })
}
