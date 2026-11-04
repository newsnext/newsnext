import type { Accessor } from "solid-js"
import type { DesktopRadarRequest } from "@/lib/mygo.gen"
import type { ResolvedRadarSuggestion } from "@/lib/radar"
import { useQuery } from "@tanstack/solid-query"
import { displayQuery } from "@/lib/display-query"

export function useRadarSuggestions(request: Accessor<DesktopRadarRequest>) {
  const suggestionsQuery = displayQuery(useQuery(() => {
    const current = request()
    const connection = current.connection!
    return {
      queryKey: ["radar", current.revision],
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const response = await fetch(new URL("/api/rpc", connection.backend), {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web", "Authorization": `Bearer ${connection.token}` },
          body: JSON.stringify({ method: "app.radar", params: {} }),
          credentials: "omit",
          signal,
        })
        const frame = await response.json() as { result: ResolvedRadarSuggestion[], error?: { message: string } }
        if (!response.ok || frame.error) throw new Error(frame.error?.message ?? `HTTP ${response.status}`)
        return frame.result
      },
      retry: false,
      refetchOnWindowFocus: false,
      gcTime: 0,
    }
  }))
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
