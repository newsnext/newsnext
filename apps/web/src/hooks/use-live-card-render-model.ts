import type { UseFeedQueryOptions } from "./use-feed-query"
import { createMemo } from "solid-js"
import { applyFeedDescriptor } from "@/lib/feed"
import { isFeedConnectionReset } from "./feed-error"
import { useFeedQuery } from "./use-feed-query"
import { useI18n } from "./use-i18n"

/** Both faces share the same Feed query and refresh state. */
export function useLiveCardRenderModel(options: UseFeedQueryOptions) {
  const i18n = useI18n()
  const query = useFeedQuery(options)
  const displayFeed = createMemo(() => {
    const feed = options.feed
    const descriptor = query.descriptor
    if (!descriptor)
      return feed
    return applyFeedDescriptor(feed, descriptor, query.metadata ?? descriptor.metadata)
  })
  const isDefinitionMissing = createMemo(() => query.isDefinitionMissing)
  const hasPreviousData = createMemo(() => query.collection !== undefined)
  const isBrowserUnavailable = createMemo(() => !isDefinitionMissing() && ["BROWSER_DISCONNECTED", "BROWSER_NOT_SELECTED", "BROWSER_CHANGED"].includes(query.errorCode ?? ""))
  const feedErrorMessage = createMemo(() => {
    if (isDefinitionMissing()) return i18n.t("feedDefinitionUnavailable")
    if (isBrowserUnavailable()) return i18n.t("feedBrowserUnavailable")
    if (!query.isError) return undefined
    if (isFeedConnectionReset(query.errorCode, query.errorMessage))
      return i18n.t(hasPreviousData() ? "refreshConnectionReset" : "loadConnectionReset")
    return query.errorMessage
      ? i18n.t(hasPreviousData() ? "refreshFeedFailedWithError" : "loadFeedFailedWithError", { error: query.errorMessage })
      : i18n.t(hasPreviousData() ? "refreshFeedFailed" : "loadFeedFailed")
  })
  return {
    get feed() {
      return displayFeed()
    },
    get collection() {
      return query.collection
    },
    get fetchedAt() {
      return query.fetchedAt
    },
    get rankingHistory() {
      return query.rankingHistory
    },
    get isDefinitionMissing() {
      return isDefinitionMissing()
    },
    get isContentFetching() {
      return query.isLoading
    },
    get isFetching() {
      return query.isFetching
    },
    get isAwaitingSnapshot() {
      return query.isAwaitingSnapshot
    },
    get feedErrorMessage() {
      return feedErrorMessage()
    },
    get feedLoginUrl() {
      return isDefinitionMissing() ? undefined : query.loginUrl
    },
    get isBrowserUnavailable() {
      return isBrowserUnavailable()
    },
    refetch: query.refetch,
  }
}
