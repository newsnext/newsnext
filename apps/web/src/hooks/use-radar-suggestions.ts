import type { ApplicationState } from "@newsnext/application/transport"
import type { RadarRequest } from "@/hooks/use-radar-launch"
import type { ResolvedRadarSuggestion } from "@/lib/radar"
import { RSS_FEED_ID } from "@newsnext/application/feed/builtin-rss"
import { actions } from "@/lib/actions"
import { daemonCall, daemonRequest } from "@/lib/daemon"
import { displayQuery } from "@/lib/display-query"
import { daemonState } from "@/store/daemon-state"

export function useRadarSuggestions(request: RadarRequest) {
  const suggestionsQuery = displayQuery(() => ({
    queryKey: ["radar"],
    queryFn: async ({ signal }) => {
      // Each panel session owns a fresh cache and has no event stream.
      // Refresh destinations before spending a single-use ticket.
      const state = await daemonCall<ApplicationState>("app.state", {}, { signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) })
      signal.throwIfAborted()
      daemonState.receive(state)
      if ("feedUrl" in request) {
        const feed = await actions.feed.get({ feedId: RSS_FEED_ID }, { signal })
        return [{
          id: "rss:subscription",
          ruleId: "rss-subscription",
          kind: "rss",
          feedId: feed.id,
          feed,
          patch: { params: { url: request.feedUrl } },
        }] satisfies ResolvedRadarSuggestion[]
      }
      return daemonRequest<ResolvedRadarSuggestion[]>("/api/radar", request, { signal })
    },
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
