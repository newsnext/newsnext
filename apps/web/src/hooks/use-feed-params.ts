import type { FeedParamSchema } from "@newsnext/sdk/models"
import type { FeedParamValues } from "@/lib/feed"
import { validateFeedParamPatch } from "@newsnext/source-engine/core"
import { useCallback, useState } from "react"
import { useI18n } from "@/hooks/use-i18n"
import { sanitizeFeedParamPatch } from "@/lib/feed"

export interface UseFeedParamsOptions {
  params?: Record<string, FeedParamSchema>
  initialValues?: FeedParamValues
}

interface FeedParamsState {
  initialValues?: FeedParamValues
  params?: Record<string, FeedParamSchema>
  savedParams: FeedParamValues
  draftParams: FeedParamValues
}

function createFeedParamsState(
  params?: Record<string, FeedParamSchema>,
  initialValues?: FeedParamValues,
): FeedParamsState {
  const savedParams = sanitizeFeedParamPatch(initialValues, params)
  return {
    initialValues,
    params,
    savedParams,
    draftParams: savedParams,
  }
}

export function useFeedParams({ params, initialValues }: UseFeedParamsOptions) {
  const { t } = useI18n()
  const [storedState, setStoredState] = useState<FeedParamsState>(() => (
    createFeedParamsState(params, initialValues)
  ))
  let state = storedState

  if (storedState.params !== params || storedState.initialValues !== initialValues) {
    state = createFeedParamsState(params, initialValues)
    setStoredState(state)
  }

  const updateDraftParam = useCallback((key: string, value: unknown) => {
    setStoredState(prev => ({
      ...prev,
      draftParams: {
        ...prev.draftParams,
        [key]: value,
      },
    }))
  }, [])

  const validation = validateFeedParamPatch(params, state.draftParams)
  const getDraftParams = useCallback(() => {
    const result = validateFeedParamPatch(params, state.draftParams)
    if (!result.valid) {
      throw new Error(Object.values(result.errors)[0] ?? t("invalidFeedParameters"))
    }
    return result.values
  }, [params, state.draftParams, t])

  const commitParams = useCallback((nextParams: FeedParamValues) => {
    setStoredState(prev => ({
      ...prev,
      savedParams: nextParams,
      draftParams: nextParams,
    }))
  }, [])

  const discardDraftParams = useCallback(() => {
    setStoredState(prev => ({
      ...prev,
      draftParams: prev.savedParams,
    }))
  }, [])

  const hasParams = Boolean(params && Object.keys(params).length > 0)
  const isDirty = JSON.stringify(state.savedParams) !== JSON.stringify(state.draftParams)

  return {
    hasParams,
    savedParams: state.savedParams,
    draftParams: state.draftParams,
    validation,
    isDirty,
    updateDraftParam,
    getDraftParams,
    commitParams,
    discardDraftParams,
  }
}
