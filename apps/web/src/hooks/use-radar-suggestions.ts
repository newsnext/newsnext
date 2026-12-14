import type { ResolvedRadarSuggestion } from "@/lib/radar"
import type { RadarRequest } from "@/lib/radar/launch"
import { daemonRequest } from "@/lib/daemon"
import { radarRequestBody } from "@/lib/radar/launch"
import { displayQuery } from "@/lib/display-query"

export function useRadarSuggestions(request: RadarRequest) {
  const suggestionsQuery = displayQuery(() => ({
    queryKey: ["radar"],
    queryFn: async ({ signal }) => daemonRequest<ResolvedRadarSuggestion[]>("/api/radar", await radarRequestBody(request, signal), { signal }),
    retry: false,
    refetchOnWindowFocus: false,
    gcTime: 0,
  }))
  return {
    get suggestions() {
      return suggestionsQuery.data
    },
    get error() {
      return suggestionsQuery.error?.message
    },
    retry: () => void suggestionsQuery.refetch(),
  }
}
