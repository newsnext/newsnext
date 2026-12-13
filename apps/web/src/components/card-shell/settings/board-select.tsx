import type { JSX } from "@solidjs/web"
import { BoardSelect } from "@/components/common/board-select"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useI18n } from "@/hooks/use-i18n"

export function CardBoardSelect(props: {
  inHeader?: boolean
  boardId?: string
  onMove: (boardId: string) => Promise<void>
  isBoardDisabled?: (boardId: string) => boolean
}): JSX.Element {
  const i18n = useI18n()
  const action = useAsyncAction(() => i18n.t("moveCardFailed"))
  return (
    <div data-card-drag-excluded={props.inHeader ? "" : undefined} class={props.inHeader ? "-ml-1.5 min-w-0 cursor-auto" : "flex flex-wrap items-center justify-between gap-3"}>
      {!props.inHeader && <span class="text-sm font-semibold opacity-80">{i18n.t("boards")}</span>}
      <BoardSelect
        variant="compact"
        value={props.boardId}
        class={props.inHeader ? "max-w-full gap-1 px-1.5 text-base font-semibold" : "max-w-full"}
        onValueChange={(id) => {
          if (props.boardId && id !== props.boardId)
            void action.run(() => props.onMove(id))
        }}
        ariaLabel={i18n.t("moveCardToBoard")}
        isBoardDisabled={id => action.isPending || Boolean(props.isBoardDisabled?.(id))}
      />
      {action.error && <span role="alert" class="text-sm text-destructive">{action.error}</span>}
    </div>
  )
}
