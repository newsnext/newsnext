import type { LiveCardViewModel, NewsItem } from "@/typings/feed"
import { applyFeedDescriptor, applyFeedMetadata } from "@/lib/feed"
import { useFeedQuery } from "./use-feed-query"
import { useI18n } from "./use-i18n"

const EMPTY_ITEMS: NewsItem[] = []

interface UseLiveCardRenderModelOptions {
  cardId?: string
  feed: LiveCardViewModel
}

/** Owns the runtime state and actions needed to render a LiveCard front. */
export function useLiveCardRenderModel({ cardId, feed }: UseLiveCardRenderModelOptions) {
  const { t } = useI18n()
  const query = useFeedQuery({
    feed,
    feedId: feed.feedId,
    cardId,
    params: feed.paramsValue,
  })
  const feedDescriptor = query.definition ?? query.result?.feed
  const resolvedFeed = feedDescriptor ? applyFeedDescriptor(feed, feedDescriptor, query.result?.feed.metadata) : feed
  // Search already has a resolved summary; retain it until full content arrives.
  const retainedMetadata = !query.result && feed.version > 0 && feedDescriptor?.version === feed.version ? feed.feedMetadata : undefined
  const displayFeed = applyFeedMetadata(resolvedFeed, query.result?.metadata ?? retainedMetadata)
  const isDefinitionMissing = query.isDefinitionMissing
  const hasPreviousData = query.result !== undefined
  const isBrowserUnavailable = !isDefinitionMissing && ["BROWSER_DISCONNECTED", "BROWSER_NOT_SELECTED", "BROWSER_CHANGED"].includes(query.errorCode ?? "")
  const feedErrorMessage = isDefinitionMissing
    ? t("feedDefinitionUnavailable")
    : isBrowserUnavailable
      ? t("feedBrowserUnavailable")
      : query.isError
        ? query.errorMessage
          ? t(hasPreviousData ? "refreshFeedFailedWithError" : "loadFeedFailedWithError", { error: query.errorMessage })
          : t(hasPreviousData ? "refreshFeedFailed" : "loadFeedFailed")
        : undefined

  return {
    feed: displayFeed,
    items: query.result?.items ?? EMPTY_ITEMS,
    historyParams: query.historyParams,
    historyVersion: query.historyVersion,
    isDefinitionMissing,
    isContentFetching: !isDefinitionMissing && query.isLoading,
    feedErrorMessage,
    feedLoginUrl: isDefinitionMissing ? undefined : query.loginUrl,
    isBrowserUnavailable,
    refetch: query.refetch,
  }
}
