import { queryOptions, useQueries, useQuery } from "@tanstack/react-query"
import { actions } from "@/lib/actions"

function feedDescriptorQueryOptions(feedId: string) {
  return queryOptions({
    queryKey: ["feed-descriptor", feedId],
    queryFn: () => actions.feed.get({ feedId }),
    networkMode: "always",
    // Catalog events invalidate descriptors, including previously missing local definitions.
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  })
}

/**
 * On-demand descriptor for one Feed. Never blocks rendering: while loading
 * `descriptor` is undefined and callers render a placeholder/snapshot
 * instead. A resolved error means the definition was removed: callers must
 * render an error and never serve snapshot items.
 */
export function useFeedDescriptor(feedId: string, options?: { enabled?: boolean }) {
  const query = useQuery({
    ...feedDescriptorQueryOptions(feedId),
    enabled: options?.enabled ?? true,
  })

  return {
    descriptor: query.data,
    descriptorError: query.error instanceof Error ? query.error : undefined,
    isDescriptorPending: query.isPending,
  }
}

/** On-demand descriptors for a set of Feeds (deduped by caller). */
export function useFeedDescriptorMap(feedIds: readonly string[]) {
  const results = useQueries({
    queries: feedIds.map(feedId => feedDescriptorQueryOptions(feedId)),
    combine: combined => ({
      descriptors: new Map(
        combined.flatMap((result, index) => {
          const feedId = feedIds[index]
          const data = result.data
          return feedId !== undefined && data !== undefined ? [[feedId, data] as const] : []
        }),
      ),
      isPending: combined.some(result => result.isPending),
    }),
  })

  return results
}
