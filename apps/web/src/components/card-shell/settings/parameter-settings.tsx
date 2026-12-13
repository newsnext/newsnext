import type { FeedParamSchemaMap } from "@newsnext/sdk/models"
import type { JSX } from "@solidjs/web"
import { createMemo, createSignal, For } from "solid-js"
import { ParamField } from "@/components/card-shell/settings/param-field"
import { CardSettingsSection } from "@/components/card-shell/settings/settings-section"
import { useI18n } from "@/hooks/use-i18n"

export interface FeedParamValidationState {
  errors: Record<string, string | undefined>
  valid: boolean
}
export interface ParameterSettingsProps {
  compact?: boolean
  params?: FeedParamSchemaMap
  draftFeedParams: Record<string, unknown>
  hasFeedParams: boolean
  hasFeedParamChanges: boolean
  feedParamValidation: FeedParamValidationState
  onFeedParamChange: (key: string, value: unknown) => void
  onSaveFeedParams: () => Promise<void> | void
  onResetFeedParams: () => Promise<void> | void
  onDiscardFeedParams: () => void
}
export function ParameterSettings(props: ParameterSettingsProps): JSX.Element | null {
  const i18n = useI18n()
  const entries = createMemo(() => Object.entries(props.params ?? {}))
  const [isEditingParams, setIsEditingParams] = createSignal(false)
  function startEditingParams(): void {
    props.onDiscardFeedParams()
    setIsEditingParams(true)
  }
  function cancelEditingParams(): void {
    props.onDiscardFeedParams()
    setIsEditingParams(false)
  }
  async function saveParams(): Promise<void> {
    await props.onSaveFeedParams()
    setIsEditingParams(false)
  }
  async function resetParams(): Promise<void> {
    await props.onResetFeedParams()
    setIsEditingParams(false)
  }
  return (
    <>
      {!props.hasFeedParams
        ? null
        : (
            <CardSettingsSection compact={props.compact} title={i18n.t("parameters")} editLabel={i18n.t("editParameters")} editing={isEditingParams()} dirty={props.hasFeedParamChanges} valid={props.feedParamValidation.valid} errorMessage={i18n.t("saveParametersFailed")} onEdit={startEditingParams} onCancel={cancelEditingParams} onSave={saveParams} onReset={resetParams}>
              <For each={entries()} keyed={entry => entry[0]}>
                {(entry) => {
                  const paramKey = () => entry()[0]
                  const param = () => entry()[1]
                  const error = createMemo(() => props.feedParamValidation.errors[paramKey()])
                  return (
                    <div>
                      <ParamField param={param()} value={props.draftFeedParams[paramKey()]} editable={isEditingParams()} onChange={nextValue => props.onFeedParamChange(paramKey(), nextValue)} />
                      {isEditingParams() && error() && <p role="alert" class="mb-1 text-right text-xs text-destructive">{error()}</p>}
                    </div>
                  )
                }}
              </For>
            </CardSettingsSection>
          )}
    </>
  )
}
