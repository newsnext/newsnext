import type { FeedParamSchemaMap } from "@newsnext/sdk/models"
import { useState } from "react"
import { ParamField } from "@/components/card-shell/settings/param-field"
import { CardSettingsSection } from "@/components/card-shell/settings/settings-section"
import { useI18n } from "@/hooks/use-i18n"

export interface FeedParamValidationState {
  errors: Record<string, string | undefined>
  valid: boolean
}

export interface ParameterSettingsProps {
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

export function ParameterSettings({
  params,
  draftFeedParams,
  hasFeedParams,
  hasFeedParamChanges,
  feedParamValidation,
  onFeedParamChange,
  onSaveFeedParams,
  onResetFeedParams,
  onDiscardFeedParams,
}: ParameterSettingsProps): React.JSX.Element | null {
  const { t } = useI18n()
  const [isEditingParams, setIsEditingParams] = useState(false)

  function startEditingParams(): void {
    onDiscardFeedParams()
    setIsEditingParams(true)
  }

  function cancelEditingParams(): void {
    onDiscardFeedParams()
    setIsEditingParams(false)
  }

  async function saveParams(): Promise<void> {
    await onSaveFeedParams()
    setIsEditingParams(false)
  }

  async function resetParams(): Promise<void> {
    await onResetFeedParams()
    setIsEditingParams(false)
  }

  if (!hasFeedParams) return null

  return (
    <CardSettingsSection
      title={t("parameters")}
      editLabel={t("editParameters")}
      editing={isEditingParams}
      dirty={hasFeedParamChanges}
      valid={feedParamValidation.valid}
      errorMessage={t("saveParametersFailed")}
      onEdit={startEditingParams}
      onCancel={cancelEditingParams}
      onSave={saveParams}
      onReset={resetParams}
    >
      {params && Object.entries(params).map(([paramKey, param]) => {
        const error = feedParamValidation.errors[paramKey]
        return (
          <div key={paramKey}>
            <ParamField
              param={param}
              value={draftFeedParams[paramKey]}
              editable={isEditingParams}
              onChange={nextValue => onFeedParamChange(paramKey, nextValue)}
            />
            {isEditingParams && error && (
              <p role="alert" className="mb-1 text-right text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
        )
      })}
    </CardSettingsSection>
  )
}
