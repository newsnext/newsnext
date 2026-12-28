import type { SettingsMode } from "./settings-section"
import type { FeedParamsOptions } from "@/hooks/use-feed-params"
import type { JSX } from "@solidjs/web"
import { createMemo, createSignal, For } from "solid-js"
import { ParamField } from "@/components/card-shell/settings/param-field"
import { CardSettingsSection } from "@/components/card-shell/settings/settings-section"
import { useFeedParams } from "@/hooks/use-feed-params"
import { useI18n } from "@/hooks/use-i18n"

export function ParameterSettings(props: FeedParamsOptions): JSX.Element {
  const parameters = useFeedParams(props)
  const i18n = useI18n()
  const entries = createMemo(() => Object.entries(props.params ?? {}))
  const [mode, setMode] = createSignal<SettingsMode>("view")
  function changeMode(next: SettingsMode) {
    if (next === "view") parameters.discard()
    setMode(next)
  }
  return (
    <>
      {entries().length > 0 && (
        <CardSettingsSection
          title={i18n.t("parameters")}
          editLabel={i18n.t("editParameters")}
          mode={mode()}
          errorMessage={i18n.t("saveParametersFailed")}
          onModeChange={changeMode}
          onSave={parameters.save()}
          onReset={parameters.reset}
        >
          <For each={entries()} keyed={entry => entry[0]}>
            {(entry) => {
              const paramKey = () => entry()[0]
              const param = () => entry()[1]
              const value = () => mode() === "reset" ? param().default : parameters.draft()[paramKey()]
              const error = () => parameters.errors()[paramKey()]
              return (
                <div class={param().type === "number" && value() === "" ? "focus-within:[&>p]:hidden" : undefined}>
                  <ParamField param={param()} value={value()} editable={mode() === "edit"} onChange={nextValue => parameters.update(paramKey(), nextValue)} />
                  {mode() === "edit" && error() && <p role="alert" class="mb-1 text-right text-xs text-destructive">{error()}</p>}
                </div>
              )
            }}
          </For>
        </CardSettingsSection>
      )}
    </>
  )
}
