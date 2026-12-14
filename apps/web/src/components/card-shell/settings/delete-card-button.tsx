import type { JSX } from "@solidjs/web"
import { ConfirmDestructiveButton } from "@/components/common/confirm-destructive-button"
import { PhTrashDuotone } from "@/components/icons/ph"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useI18n } from "@/hooks/use-i18n"

export function DeleteCardButton(props: {
  onDelete: () => Promise<void>
  label: string
  pendingLabel: string
  errorMessage: string
}): JSX.Element {
  const i18n = useI18n()
  const action = useAsyncAction(() => props.errorMessage)
  return (
    <>
      <ConfirmDestructiveButton
        appearance="icon-expand"
        size="icon"
        icon={<PhTrashDuotone />}
        label={props.label}
        confirmLabel={i18n.t("delete")}
        resetAfterMs={3000}
        pending={action.isPending}
        pendingLabel={props.pendingLabel}
        class="size-auto gap-0 p-0 [&_svg:not([class*='size-'])]:size-[1.2em] border-0 text-lg opacity-50 hover:opacity-85 data-[confirmation=armed]:h-6 data-[confirmation=armed]:gap-0.5 data-[confirmation=armed]:px-2 data-[confirmation=armed]:text-xs data-[confirmation=armed]:opacity-100 active:not-aria-[haspopup]:translate-y-0"
        title={action.error ?? undefined}
        onArm={action.resetError}
        onConfirm={() => {
          void action.run(props.onDelete)
        }}
      />
      {action.error && <span role="alert" class="sr-only">{action.error}</span>}
    </>
  )
}
