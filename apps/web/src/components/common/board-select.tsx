import type { JSX } from "@solidjs/web"
import type { Board } from "@/lib/board"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@newsnext/ui/components/dropdown-menu"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo, For } from "solid-js"
import { PhCaretDown } from "@/components/icons/ph"
import { useI18n } from "@/hooks/use-i18n"
import { boards as storeBoards } from "@/store/board"

interface BoardSelectProps {
  boards?: Pick<Board, "id" | "name">[]
  value: string | undefined
  onValueChange: (boardId: string) => void
  ariaLabel: string
  align?: "start" | "center" | "end"
  class?: string
  isBoardDisabled?: (boardId: string) => boolean
}
export function BoardSelect(props: BoardSelectProps): JSX.Element {
  const i18n = useI18n()
  const boards = () => props.boards ?? storeBoards()
  const selectedBoard = createMemo(() => boards().find(board => board.id === props.value))
  const label = createMemo(() => selectedBoard()?.name ?? i18n.t("noBoards"))
  return (
    <DropdownMenu placement={props.align === "center" ? "bottom" : `bottom-${props.align ?? "end"}`}>
      <DropdownMenuTrigger class={cn("flex h-8 min-w-0 max-w-48 items-center gap-1.5 rounded-lg px-2 text-sm outline-none transition-colors hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-theme-400 data-expanded:bg-foreground/5 motion-reduce:transition-none", props.class)} onClick={event => event.stopPropagation()} aria-label={props.ariaLabel}>
        <span class="truncate">{label()}</span>
        <PhCaretDown aria-hidden="true" class="size-3 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent onClick={event => event.stopPropagation()}>
        {boards().length === 0
          ? <DropdownMenuItem disabled>{i18n.t("noBoardsAvailable")}</DropdownMenuItem>
          : (
              <DropdownMenuRadioGroup value={props.value} onValueChange={props.onValueChange}>
                <For each={boards()} keyed={value => value.id}>
                  {board => (
                    <DropdownMenuRadioItem value={board().id} disabled={props.isBoardDisabled?.(board().id)}>
                      {board().name}
                    </DropdownMenuRadioItem>
                  )}
                </For>
              </DropdownMenuRadioGroup>
            )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
