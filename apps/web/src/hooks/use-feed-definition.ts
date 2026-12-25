import type { Accessor } from "solid-js"
import { RSS_FEED_ID } from "@newsnext/application/feed/builtin-rss"
import { actions } from "@/lib/actions"
import { displayQuery } from "@/lib/display-query"

/** Parameter schemas are shared by Feed and fetched only when details are opened. */
export function useFeedDefinition(feedId: Accessor<string>, active: Accessor<boolean>, params?: Accessor<Record<string, unknown> | undefined>) {
  return displayQuery(() => {
    const id = feedId()
    // RSS permissions depend on the subscription URL. Other definitions remain shared.
    const input = id === RSS_FEED_ID ? { feedId: id, params: params?.() ?? {} } : { feedId: id }
    return {
      queryKey: input.params ? ["feed-definition", id, input.params] : ["feed-definition", id],
      queryFn: ({ signal }: { signal: AbortSignal }) => actions.feed.get(input, { signal }),
      enabled: active(),
      staleTime: Infinity,
      retry: false,
    }
  })
}
