import type { LiveCardViewModel, NewsItem } from "@/typings/source"
import { applySourceDescriptor, applySourceLoaderMetadata, applySourceSnapshot } from "@/lib/source"
import { useI18n } from "./use-i18n"
import { useSourceDescriptor } from "./use-source-descriptor"
import { useSourceQuery } from "./use-source-query"

const EMPTY_ITEMS: NewsItem[] = []

interface UseLiveCardRenderModelOptions {
  cardId?: string
  source: LiveCardViewModel
}

/** Owns the runtime state and actions needed to render a LiveCard front. */
export function useLiveCardRenderModel({ cardId, source }: UseLiveCardRenderModelOptions) {
  const { t } = useI18n()
  const query = useSourceQuery({
    source,
    sourceId: source.sourceId,
    cardId,
    params: source.paramsValue,
    freshLoadEnabled: true,
  })
  const { descriptor, descriptorError, isDescriptorPending } = useSourceDescriptor(
    source.sourceId,
    { enabled: cardId !== undefined },
  )
  const resolvedSource = query.result?.source
    ? applySourceSnapshot(source, query.result.source)
    : descriptor
      ? applySourceDescriptor(source, descriptor)
      : source
  const displaySource = applySourceLoaderMetadata(resolvedSource, query.result?.metadata)
  // A removed definition is an error: retained items must not outlive the
  // executable Source definition that gives them meaning.
  const isDefinitionMissing = cardId !== undefined
    && !isDescriptorPending
    && descriptorError !== undefined
  const sourceErrorMessage = isDefinitionMissing
    ? t("loadSourceFailedWithError", { error: descriptorError.message || source.sourceId })
    : query.isError
      ? query.errorMessage
        ? t("loadSourceFailedWithError", { error: query.errorMessage })
        : t("loadSourceFailed")
      : undefined

  return {
    source: displaySource,
    items: isDefinitionMissing ? EMPTY_ITEMS : query.result?.items ?? EMPTY_ITEMS,
    annotations: isDefinitionMissing ? undefined : query.result?.annotations,
    historyParams: query.historyParams,
    isContentFetching: !isDefinitionMissing && query.isLoading,
    sourceErrorMessage,
    sourceLoginUrl: isDefinitionMissing ? undefined : query.loginUrl,
    sourceWorkerTakeover: undefined,
    refetch: query.refetch,
  }
}
