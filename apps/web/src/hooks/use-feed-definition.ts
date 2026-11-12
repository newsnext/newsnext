import type { Accessor } from "solid-js"
import { actions } from "@/lib/actions"
import { displayQuery } from "@/lib/display-query"

/** Parameter schemas are shared by Feed and fetched only when details are opened. */
export function useFeedDefinition(feedId: Accessor<string>, active: Accessor<boolean>) {
  return displayQuery(() => {
    const id = feedId()
    return {
      queryKey: ["feed-definition", id],
      queryFn: ({ signal }: { signal: AbortSignal }) => actions.feed.get({ feedId: id }, { signal }),
      enabled: active(),
      staleTime: Infinity,
      retry: false,
    }
  })
}
