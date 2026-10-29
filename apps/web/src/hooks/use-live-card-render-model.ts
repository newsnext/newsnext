import type { LiveCardViewModel, NewsItem } from "@/typings/feed"
import { applyFeedDescriptor, applyFeedMetadata } from "@/lib/feed"
import { useFeedDescriptor } from "./use-feed-descriptor"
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
  const { descriptor, descriptorError, isDescriptorPending } = useFeedDescriptor(
    feed.feedId,
    { enabled: cardId !== undefined },
  )
  const feedDescriptor = query.result?.feed ?? descriptor
  const resolvedFeed = feedDescriptor ? applyFeedDescriptor(feed, feedDescriptor, query.result?.feed.metadata) : feed
  const displayFeed = applyFeedMetadata(resolvedFeed, query.result?.metadata)
  // A removed definition is an error: retained items must not outlive the
  // executable Feed definition that gives them meaning.
  const isDefinitionMissing = cardId !== undefined
    && !isDescriptorPending
    && descriptorError !== undefined
  const hasPreviousData = query.result !== undefined
  const isBrowserUnavailable = !isDefinitionMissing && ["BROWSER_DISCONNECTED", "BROWSER_NOT_SELECTED", "BROWSER_CHANGED"].includes(query.errorCode ?? "")
  const feedErrorMessage = isDefinitionMissing
    ? t("loadFeedFailedWithError", { error: descriptorError.message || feed.feedId })
    : isBrowserUnavailable
      ? t("feedBrowserUnavailable")
      : query.isError
        ? query.errorMessage
          ? t(hasPreviousData ? "refreshFeedFailedWithError" : "loadFeedFailedWithError", { error: query.errorMessage })
          : t(hasPreviousData ? "refreshFeedFailed" : "loadFeedFailed")
        : undefined

  return {
    feed: displayFeed,
    items: isDefinitionMissing ? EMPTY_ITEMS : query.result?.items ?? EMPTY_ITEMS,
    historyParams: query.historyParams,
    isContentFetching: !isDefinitionMissing && query.isLoading,
    feedErrorMessage,
    feedLoginUrl: isDefinitionMissing ? undefined : query.loginUrl,
    isBrowserUnavailable,
    refetch: query.refetch,
  }
}
