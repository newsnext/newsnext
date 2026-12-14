import type { QueryClient } from "@tanstack/solid-query"

/** Board cards and search previews can both observe a single full query. */
export function observeActiveLiveCards(client: QueryClient, publish: (ids: string[]) => void): () => void {
  const cache = client.getQueryCache()
  let previous: string[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  const schedule = () => {
    if (timer !== undefined) return
    // Intersection callbacks flush microtasks between cards. Batch the whole
    // turn without relying on animation frames, which pause in hidden tabs.
    timer = setTimeout(() => {
      timer = undefined
      const ids = cache.findAll({ queryKey: ["card"], type: "active" })
        .flatMap(({ queryKey }) => queryKey.length === 2 && typeof queryKey[1] === "string" ? [queryKey[1]] : [])
        .sort()
      if (ids.length === previous.length && ids.every((id, index) => id === previous[index]))
        return
      previous = ids
      publish(ids)
    }, 0)
  }
  const unsubscribe = cache.subscribe(({ query, type }) => {
    if (query.queryKey[0] === "card" && (type === "observerAdded" || type === "observerRemoved" || type === "observerOptionsUpdated" || type === "removed"))
      schedule()
  })
  schedule()
  return () => {
    unsubscribe()
    clearTimeout(timer)
    if (previous.length)
      publish([])
  }
}
