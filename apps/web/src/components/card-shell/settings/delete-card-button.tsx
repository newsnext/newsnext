import type { JSX } from "@solidjs/web"
import type { BoardItemTarget } from "@/lib/board/board-item"
import { PhTrashDuotone } from "@newsnext/ui/components/icons"
import { ConfirmDestructiveButton } from "@/components/common/confirm-destructive-button"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useI18n } from "@/hooks/use-i18n"
import { deleteBoardItem } from "@/store/board-item"

export function DeleteCardButton(props: { target: BoardItemTarget }): JSX.Element {
  const i18n = useI18n()
  const widget = () => props.target.kind === "widget"
  const action = useAsyncAction(() => i18n.t(widget() ? "removeLiveWidgetFailed" : "deleteLiveCardFailed"))
  return (
    <>
      <ConfirmDestructiveButton
        appearance="icon-expand"
        size="icon"
        icon={<PhTrashDuotone />}
        label={i18n.t(widget() ? "removeLiveWidget" : "deleteLiveCard")}
        confirmLabel={i18n.t("delete")}
        resetAfterMs={3000}
        pending={action.isPending}
        pendingLabel={i18n.t(widget() ? "removingWidget" : "deletingLiveCard")}
        class="size-auto gap-0 p-0 [&_svg:not([class*='size-'])]:size-[1.2em] border-0 text-lg opacity-50 hover:opacity-85 data-[confirmation=armed]:h-6 data-[confirmation=armed]:gap-1 data-[confirmation=armed]:px-2 data-[confirmation=armed]:text-xs data-[confirmation=armed]:opacity-100 active:not-aria-[haspopup]:translate-y-0"
        title={action.error ?? undefined}
        onArm={action.resetError}
        onConfirm={() => {
          void action.run(async () => {
            await deleteBoardItem(props.target)
          })
        }}
      />
      {action.error && <span role="alert" class="sr-only">{action.error}</span>}
    </>
  )
}
