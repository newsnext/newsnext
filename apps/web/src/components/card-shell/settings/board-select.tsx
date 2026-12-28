import type { BoardItemTarget } from "@/lib/board/board-item"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@newsnext/ui/components/dropdown-menu"
import { PhCaretDown } from "@newsnext/ui/components/icons"
import { For } from "solid-js"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useI18n } from "@/hooks/use-i18n"
import { applicationData } from "@/store/board"
import { moveBoardItem } from "@/store/board-item"

export function CardBoardSelect(props: { target: BoardItemTarget }) {
  const i18n = useI18n()
  const action = useAsyncAction(() => i18n.t("moveCardFailed"))
  const move = (id: string) => {
    if (id === props.target.boardId) return
    void action.run(async () => {
      await moveBoardItem(props.target, id)
    })
  }
  return (
    <div data-card-drag-excluded class="-ml-2 min-w-0 cursor-auto">
      <DropdownMenu>
        <DropdownMenuTrigger
          class="flex h-(--control-compact) min-w-0 max-w-full items-center gap-1 curve-row clip-control px-2 text-base font-semibold outline-none transition-colors hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-theme-400 data-open:bg-foreground/5 motion-reduce:transition-none"
          onClick={event => event.stopPropagation()}
          aria-label={i18n.t("moveCardToBoard")}
        >
          <span class="truncate">{applicationData().boards[props.target.boardId]?.name ?? i18n.t("noBoards")}</span>
          <PhCaretDown aria-hidden="true" class="size-3 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onClick={event => event.stopPropagation()}>
          <DropdownMenuRadioGroup value={props.target.boardId} onValueChange={move}>
            <For each={applicationData().boardOrder} fallback={<DropdownMenuItem disabled>{i18n.t("noBoardsAvailable")}</DropdownMenuItem>}>
              {id => (
                <DropdownMenuRadioItem value={id} disabled={action.isPending}>
                  {applicationData().boards[id]?.name}
                </DropdownMenuRadioItem>
              )}
            </For>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {action.error && <span role="alert" class="text-sm text-destructive">{action.error}</span>}
    </div>
  )
}
