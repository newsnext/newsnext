import type { LiveCardViewModel, NewsItem } from "@/typings/feed"
import { createMemo } from "solid-js"
import { applyFeedDescriptor, applyFeedMetadata } from "@/lib/feed"
import { useFeedQuery } from "./use-feed-query"
import { useI18n } from "./use-i18n"

const EMPTY_ITEMS: NewsItem[] = []
interface UseLiveCardRenderModelOptions {
  cardId?: string
  feed: LiveCardViewModel
}
/** Owns the runtime state and actions needed to render a LiveCard front. */
export function useLiveCardRenderModel(options: UseLiveCardRenderModelOptions) {
  const i18n = useI18n()
  const query = useFeedQuery({
    get feed() {
      return options.feed
    },
    get feedId() {
      return options.feed.feedId
    },
    get cardId() {
      return options.cardId
    },
    get params() {
      return options.feed.paramsValue
    },
  })
  const feedDescriptor = createMemo(() => query.definition ?? query.result?.feed)
  const resolvedFeed = createMemo(() => feedDescriptor() ? applyFeedDescriptor(options.feed, feedDescriptor()!, query.result?.feed.metadata) : options.feed)
  // Search already has a resolved summary; retain it until full content arrives.
  const retainedMetadata = createMemo(() => !query.result && options.feed.version > 0 && feedDescriptor()?.version === options.feed.version ? options.feed.feedMetadata : undefined)
  const displayFeed = createMemo(() => applyFeedMetadata(resolvedFeed(), query.result?.metadata ?? retainedMetadata()))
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
