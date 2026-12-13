import type { JSX } from "@solidjs/web"
import { Button } from "@newsnext/ui/components/button"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useI18n } from "@/hooks/use-i18n"

interface CardSettingsSectionProps {
  compact?: boolean
  title: string
  editLabel: string
  editing: boolean
  dirty: boolean
  valid?: boolean
  errorMessage: string
  onEdit: () => void
  onCancel: () => void
  onSave: () => Promise<void>
  onReset?: () => Promise<void>
  children: JSX.Element
}
export function CardSettingsSection(props: CardSettingsSectionProps): JSX.Element {
  const i18n = useI18n()
  const action = useAsyncAction(() => props.errorMessage)
  return (
    <section data-compact={props.compact || undefined} class={props.compact ? "group/settings py-3 text-sm" : "flex flex-col text-sm"}>
      <div class={props.compact ? "flex flex-wrap items-center justify-between gap-2" : "mb-2 flex flex-wrap items-start justify-between gap-2"}>
        <span class={props.compact ? "font-semibold" : "inline-block border-b border-border/60 pb-1 font-semibold opacity-80"}>{props.title}</span>
        {props.editing
          ? (
              <div class="ml-auto flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  class="h-6 px-2"
                  disabled={action.isPending}
                  onClick={() => {
                    action.resetError()
                    props.onCancel()
                  }}
                >
                  {i18n.t("cancel")}
                </Button>
                {props.onReset && <Button type="button" variant="secondary" size="sm" class="h-6 px-2" disabled={action.isPending} onClick={() => void action.run(props.onReset!)}>{i18n.t("reset")}</Button>}
                <Button type="button" tone="theme" size="sm" class={props.compact ? "h-6 px-2 disabled:opacity-50" : "h-6 px-2"} disabled={action.isPending || !props.dirty || !(props.valid ?? true)} onClick={() => void action.run(props.onSave)}>{i18n.t("save")}</Button>
              </div>
            )
          : (
              <Button
                type="button"
                variant={props.compact ? "ghost" : "default"}
                tone={props.compact ? undefined : "theme"}
                size="sm"
                title={props.editLabel}
                aria-label={props.editLabel}
                class={props.compact ? "-mr-1.5 h-6 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-foreground/5 hover:text-foreground" : "h-6 px-2"}
                disabled={action.isPending}
                onClick={() => {
                  action.resetError()
                  props.onEdit()
                }}
              >
                {i18n.t("edit")}
              </Button>
            )}
      </div>
      <fieldset disabled={action.isPending} class={props.compact ? "min-w-0 space-y-1 not-empty:mt-2 empty:hidden" : "min-w-0"}>{props.children}</fieldset>
      {action.error && <p role="alert" class="text-sm text-destructive">{action.error}</p>}
    </section>
  )
}
