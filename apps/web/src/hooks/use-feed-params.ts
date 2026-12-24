import type { FeedParamSchema } from "@newsnext/sdk/models"
import type { FeedParamValues } from "@/lib/feed"
import { validateFeedParamPatch } from "@newsnext/source-engine/params"
import { isEqual } from "es-toolkit"
import { createMemo, createStore, deep, reconcile, snapshot } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"
import { sanitizeFeedParamPatch } from "@/lib/feed"

export interface UseFeedParamsOptions {
  params?: Record<string, FeedParamSchema>
  initialValues?: FeedParamValues
}
export function useFeedParams(options: UseFeedParamsOptions) {
  const i18n = useI18n()
  // A Widget's card selection shares storage with ordinary fields. Changing
  // that separate selection must not invalidate an unfinished parameter edit.
  const reset = createMemo(() => ({
    schema: deep(options.params),
    values: sanitizeFeedParamPatch(deep(options.initialValues), options.params),
  }), { equals: isEqual })
  const [state, setState] = createStore(() => {
    const initial = reset().values
    return { savedParams: structuredClone(initial), draftParams: structuredClone(initial) }
  })
  const validation = createMemo(() => validateFeedParamPatch(options.params, state.draftParams))
  const commitParams = (next: FeedParamValues) => setState((d) => {
    reconcile(structuredClone(next))(d.savedParams)
    reconcile(structuredClone(next))(d.draftParams)
  })
  return { get draftParams() {
    return state.draftParams
  }, get validation() {
    return validation()
  }, get isDirty() {
    return !isEqual(deep(state.savedParams), deep(state.draftParams))
  }, updateDraftParam: (key: string, value: unknown) => setState((d) => {
    d.draftParams[key] = value
  }), getDraftParams: () => {
    const result = validation()
    if (!result.valid)
      throw new Error(Object.values(result.errors)[0] ?? i18n.t("invalidFeedParameters"))
    return result.values
  }, commitParams, discardDraftParams: () => setState((d) => {
    reconcile(structuredClone(snapshot(state.savedParams)))(d.draftParams)
  }) }
}
