import type { JSX } from "@solidjs/web"
import { Button } from "@newsnext/ui/components/button"
import { PhArrowCounterClockwise, PhCircleDashed } from "@newsnext/ui/components/icons"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useI18n } from "@/hooks/use-i18n"

export type SettingsMode = "view" | "edit" | "reset"

interface CardSettingsSectionProps {
  title: string
  editLabel: string
  mode: SettingsMode
  errorMessage: string
  onModeChange: (mode: SettingsMode) => void
  onSave?: () => Promise<void>
  onReset?: () => Promise<void>
  children: JSX.Element
}
export function CardSettingsSection(props: CardSettingsSectionProps): JSX.Element {
  const i18n = useI18n()
  const action = useAsyncAction(() => props.errorMessage)
  const resetting = () => props.mode === "reset"
  const resetLabel = () => i18n.t(resetting() ? "undoReset" : "reset")
  function changeMode(mode: SettingsMode) {
    action.resetError()
    props.onModeChange(mode)
  }
  const submit = () => resetting() ? props.onReset : props.onSave
  async function save() {
    const operation = submit()
    if (operation && await action.run(operation))
      changeMode("view")
  }
  return (
    <section class="py-2 first:pt-0 text-sm group-data-short/widget:py-1">
      <div class="flex flex-wrap items-center gap-1">
        <span class="font-semibold">{props.title}</span>
        {props.mode === "view"
          ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                title={props.editLabel}
                aria-label={props.editLabel}
                shape="row"
                class="ml-auto text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
                onClick={() => changeMode("edit")}
              >
                {i18n.t("edit")}
              </Button>
            )
          : (
              <>
                {props.onReset && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    title={resetLabel()}
                    aria-label={resetLabel()}
                    class="px-1.5 text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
                    disabled={action.isPending}
                    onClick={() => changeMode(resetting() ? "edit" : "reset")}
                  >
                    <PhArrowCounterClockwise class="size-4" />
                    {resetting() && resetLabel()}
                  </Button>
                )}
                <div class="ml-auto flex items-center gap-1">
                  <Button type="button" variant="ghost" size="xs" class="text-muted-foreground hover:bg-foreground/5 hover:text-foreground" disabled={action.isPending} onClick={() => changeMode("view")}>
                    {i18n.t("cancel")}
                  </Button>
                  <Button
                    type="button"
                    tone="theme"
                    size="xs"
                    class="relative disabled:opacity-40"
                    aria-busy={action.isPending ? "true" : "false"}
                    aria-label={i18n.t(action.isPending ? "saving" : "save")}
                    disabled={action.isPending || !submit()}
                    onClick={() => void save()}
                  >
                    <span class={action.isPending ? "invisible" : undefined}>{i18n.t("save")}</span>
                    {action.isPending && <PhCircleDashed class="absolute motion-safe:animate-spin" />}
                  </Button>
                </div>
              </>
            )}
      </div>
      {resetting() && <p role="status" class="mt-1 text-xs text-muted-foreground">{i18n.t("saveToReset")}</p>}
      <fieldset disabled={action.isPending} class="min-w-0 space-y-1 not-empty:mt-2 empty:hidden">{props.children}</fieldset>
      {action.error && <p role="alert" class="text-sm text-destructive">{action.error}</p>}
    </section>
  )
}
