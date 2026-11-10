import type { LiveCardViewModel, NewsItem } from "@/types/feed"
import { resolveLiveCardMetadata } from "@newsnext/application/feed/live-cards"
import { createMemo } from "solid-js"
import { applyFeedDescriptor, applyFeedMetadata } from "@/lib/feed"
import { useFeedQuery } from "./use-feed-query"
import { useI18n } from "./use-i18n"

const EMPTY_ITEMS: NewsItem[] = []
interface UseLiveCardRenderModelOptions {
  cardId?: string
  feed: LiveCardViewModel
  active: boolean
}
/** Owns the runtime state and actions needed to render a LiveCard front. */
export function useLiveCardRenderModel(options: UseLiveCardRenderModelOptions) {
  const i18n = useI18n()
  const query = useFeedQuery({
    get active() {
      return options.active
    },
    get feed() {
      return options.feed
    },
    get cardId() {
      return options.cardId
    },
  })
  const displayFeed = createMemo(() => {
    const feed = options.feed
    const result = query.result
    const descriptor = query.definition ?? result?.feed
    if (!descriptor)
      return feed
    if (options.cardId || !result)
      return applyFeedDescriptor(feed, descriptor, query.metadata)
    // Draft Feed loads carry their automatic metadata in the Feed result.
    const { feedMetadata } = resolveLiveCardMetadata({ defaults: result.feed.metadata, initialMetadata: feed.initialMetadata })
    return applyFeedMetadata(applyFeedDescriptor(feed, descriptor, feedMetadata), result.metadata)
  })
  const isDefinitionMissing = createMemo(() => query.isDefinitionMissing)
  const hasPreviousData = createMemo(() => query.result !== undefined)
  const isBrowserUnavailable = createMemo(() => !isDefinitionMissing() && ["BROWSER_DISCONNECTED", "BROWSER_NOT_SELECTED", "BROWSER_CHANGED"].includes(query.errorCode ?? ""))
  const feedErrorMessage = createMemo(() => isDefinitionMissing()
    ? i18n.t("feedDefinitionUnavailable")
    : isBrowserUnavailable()
      ? i18n.t("feedBrowserUnavailable")
      : query.isError
        ? query.errorMessage
          ? i18n.t(hasPreviousData() ? "refreshFeedFailedWithError" : "loadFeedFailedWithError", { error: query.errorMessage })
          : i18n.t(hasPreviousData() ? "refreshFeedFailed" : "loadFeedFailed")
        : undefined)
  return {
    get feed() {
      return displayFeed()
    },
    get items() {
      return query.result?.items ?? EMPTY_ITEMS
    },
    get historyParams() {
      return query.historyParams
    },
    get historyVersion() {
      return query.historyVersion
    },
    get isDefinitionMissing() {
      return isDefinitionMissing()
    },
    get isContentFetching() {
      return !isDefinitionMissing() && query.isLoading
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
    get refetch() {
      return query.refetch
    },
  }
}
