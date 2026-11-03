import type { ResolvedRadarSuggestion } from "@/lib/radar"
import { queryOptions, useQuery } from "@tanstack/solid-query"
import { daemonCall } from "@/lib/daemon"
import { displayQuery } from "@/lib/display-query"

export const radarSuggestionsQuery = queryOptions({
  queryKey: ["radar"],
  queryFn: queryContext => daemonCall<ResolvedRadarSuggestion[]>("app.radar", {}, queryContext.signal),
  retry: false,
  refetchOnMount: false,
  retryOnMount: false,
  refetchOnWindowFocus: false,
})

export function useRadarSuggestions() {
  const suggestionsQuery = displayQuery(useQuery(() => radarSuggestionsQuery))
  return {
    get suggestions() {
      return suggestionsQuery.data ?? (suggestionsQuery.isPending ? null : [])
    },
    get error() {
      return suggestionsQuery.error?.message
    },
    retry: () => void suggestionsQuery.refetch(),
  }
}
