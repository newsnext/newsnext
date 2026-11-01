import { isPending, latest } from "solid-js"
/**
 * Each panel owns its loading, retained content and error UI. Solid Query's async
 * data node must not hold Board readiness on a disabled/background request.
 */
export function displayQuery<Query extends { readonly data: unknown, readonly isLoadingError: boolean, readonly isPending: boolean, readonly fetchStatus: string }>(query: Query): Query {
  const isFetching = () => query.fetchStatus === "fetching"
    || (!query.isPending && !query.isLoadingError && isPending(() => query.data))
  return new Proxy(query, {
    get(target, key, receiver) {
      if (key === "isFetching") return isFetching()
      if (key === "isLoading") return target.isPending && isFetching()
      if (key === "isRefetching") return !target.isPending && isFetching()
      if (key === "data")
        return latest(() => (target.isPending || target.isLoadingError) ? undefined : target.data)
      return Reflect.get(target, key, receiver)
    },
  })
}
