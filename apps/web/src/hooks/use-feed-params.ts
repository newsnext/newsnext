import type { FeedParamSchema } from "@newsnext/sdk/models"
import type { FeedParamValues } from "@/lib/feed"
import { validateFeedParamPatch } from "@newsnext/source-engine/params"
import { createMemo, createStore, reconcile, snapshot, untrack } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"
import { sanitizeFeedParamPatch } from "@/lib/feed"

export interface UseFeedParamsOptions {
  params?: Record<string, FeedParamSchema>
  initialValues?: FeedParamValues
}
export function useFeedParams(options: UseFeedParamsOptions) {
  const i18n = useI18n()
  const values = () => sanitizeFeedParamPatch(options.initialValues, options.params)
  const signature = createMemo(() => JSON.stringify([options.params, options.initialValues]))
  const reset = createMemo(() => {
    signature()
    return untrack(values)
  })
  const [state, setState] = createStore(() => {
    const initial = reset()
    return { savedParams: structuredClone(initial), draftParams: structuredClone(initial) }
  })
  const validation = createMemo(() => validateFeedParamPatch(options.params, state.draftParams))
  const commitParams = (next: FeedParamValues) => setState((d) => {
    reconcile(structuredClone(next))(d.savedParams)
    reconcile(structuredClone(next))(d.draftParams)
  })
  return { get hasParams() {
    return Boolean(options.params && Object.keys(options.params).length)
  }, get savedParams() {
    return state.savedParams
  }, get draftParams() {
    return state.draftParams
  }, get validation() {
    return validation()
  }, get isDirty() {
    return JSON.stringify(state.savedParams) !== JSON.stringify(state.draftParams)
  }, updateDraftParam: (key: string, value: unknown) => setState((d) => {
    d.draftParams[key] = value
  }), getDraftParams: () => {
    const result = validateFeedParamPatch(options.params, state.draftParams)
    if (!result.valid)
      throw new Error(Object.values(result.errors)[0] ?? i18n.t("invalidFeedParameters"))
    return result.values
  }, commitParams, discardDraftParams: () => setState((d) => {
    reconcile(structuredClone(snapshot(state.savedParams)))(d.draftParams)
  }) }
}
