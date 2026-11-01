import type { JSX } from "@solidjs/web"
import { Button } from "@newsnext/ui/components/button"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useI18n } from "@/hooks/use-i18n"

interface CardSettingsSectionProps {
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
    <section class="flex flex-col text-sm">
      <div class="mb-2 flex flex-wrap items-start justify-between gap-2">
        <span class="inline-block border-b border-border/60 pb-1 font-semibold opacity-80">{props.title}</span>
        {props.editing
          ? (
              <div class="ml-auto flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  tone="theme"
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
                {props.onReset && <Button type="button" variant="outline" tone="theme" size="sm" class="h-6 px-2" disabled={action.isPending} onClick={() => void action.run(props.onReset!)}>{i18n.t("reset")}</Button>}
                <Button type="button" tone="theme" size="sm" class="h-6 px-2" disabled={action.isPending || !props.dirty || !(props.valid ?? true)} onClick={() => void action.run(props.onSave)}>{i18n.t("save")}</Button>
              </div>
            )
          : (
              <Button
                type="button"
                tone="theme"
                size="sm"
                title={props.editLabel}
                class="h-6 px-2"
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
      <fieldset disabled={action.isPending} class="min-w-0">{props.children}</fieldset>
      {action.error && <p role="alert" class="text-sm text-destructive">{action.error}</p>}
    </section>
  )
}
