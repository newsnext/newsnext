import type { JSX } from "@solidjs/web"
import { CardBoardSelect } from "@/components/card-shell/settings/board-select"
import { DeleteCardButton } from "@/components/card-shell/settings/delete-card-button"
import { useI18n } from "@/hooks/use-i18n"
import { actions } from "@/lib/actions"

export function DeleteWidgetButton(props: {
  liveWidgetId: string
}): JSX.Element {
  const i18n = useI18n()
  return (
    <DeleteCardButton
      label={i18n.t("removeLiveWidget")}
      pendingLabel={i18n.t("removingWidget")}
      errorMessage={i18n.t("removeLiveWidgetFailed")}
      onDelete={async () => {
        await actions.liveWidget.delete({ liveWidgetId: props.liveWidgetId })
      }}
    />
  )
}
export function WidgetBoardSelect(props: {
  boardId: string
  liveWidgetId: string
}): JSX.Element {
  return (
    <CardBoardSelect
      boardId={props.boardId}
      onMove={async (targetBoardId) => {
        await actions.liveWidget.move({ liveWidgetId: props.liveWidgetId, boardId: targetBoardId })
      }}
    />
  )
}
