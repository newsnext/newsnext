import type { ResolvedRadarSuggestion } from "@/lib/radar"
import { useQuery } from "@tanstack/react-query"
import { daemonCall } from "@/lib/daemon"

export function useCurrentTabRadarSuggestions() {
  const { data, error, isPending, refetch } = useQuery({
    queryKey: ["radar"],
    queryFn: ({ signal }) => daemonCall<ResolvedRadarSuggestion[]>("app.radar", {}, signal),
    retry: false,
    refetchOnWindowFocus: false,
  })
  return { suggestions: data ?? (isPending ? null : []), error: error?.message, retry: () => void refetch() }
}
