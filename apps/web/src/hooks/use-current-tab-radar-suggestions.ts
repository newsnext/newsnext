import type { ResolvedRadarSuggestion } from "@/lib/radar"
import { useQuery } from "@tanstack/solid-query"
import { daemonCall } from "@/lib/daemon"
import { displayQuery } from "@/lib/display-query"

export function useCurrentTabRadarSuggestions() {
  const suggestionsQuery = displayQuery(useQuery(() => ({
    queryKey: ["radar"],
    queryFn: queryContext => daemonCall<ResolvedRadarSuggestion[]>("app.radar", {}, queryContext.signal),
    retry: false,
    refetchOnWindowFocus: false,
  })))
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
