import type { UseFeedParamsOptions } from "@/hooks/use-feed-params"
import type { JSX } from "@solidjs/web"
import { createMemo, createSignal, For } from "solid-js"
import { ParamField } from "@/components/card-shell/settings/param-field"
import { CardSettingsSection } from "@/components/card-shell/settings/settings-section"
import { useFeedParams } from "@/hooks/use-feed-params"
import { useI18n } from "@/hooks/use-i18n"

interface ParameterSettingsProps extends UseFeedParamsOptions {
  onSave: (params: Record<string, unknown>) => Promise<void> | void
  onReset: () => Promise<void> | void
}
export function ParameterSettings(props: ParameterSettingsProps): JSX.Element {
  const parameters = useFeedParams(props)
  const i18n = useI18n()
  const entries = createMemo(() => Object.entries(props.params ?? {}))
  const [editing, setEditing] = createSignal(false)
  function cancel() {
    parameters.discardDraftParams()
    setEditing(false)
  }
  async function save() {
    const next = parameters.getDraftParams()
    await props.onSave(next)
    parameters.commitParams(next)
    setEditing(false)
  }
  async function reset() {
    await props.onReset()
    parameters.commitParams({})
    setEditing(false)
  }
  return (
    <>
      {entries().length > 0 && (
        <CardSettingsSection
          title={i18n.t("parameters")}
          editLabel={i18n.t("editParameters")}
          editing={editing()}
          dirty={parameters.isDirty}
          valid={parameters.validation.valid}
          errorMessage={i18n.t("saveParametersFailed")}
          onEdit={() => setEditing(true)}
          onCancel={cancel}
          onSave={save}
          onReset={reset}
        >
          <For each={entries()} keyed={entry => entry[0]}>
            {(entry) => {
              const paramKey = () => entry()[0]
              const param = () => entry()[1]
              const error = createMemo(() => parameters.validation.errors[paramKey()])
              return (
                <div>
                  <ParamField param={param()} value={parameters.draftParams[paramKey()]} editable={editing()} onChange={nextValue => parameters.updateDraftParam(paramKey(), nextValue)} />
                  {editing() && error() && <p role="alert" class="mb-1 text-right text-xs text-destructive">{error()}</p>}
                </div>
              )
            }}
          </For>
        </CardSettingsSection>
      )}
    </>
  )
}
