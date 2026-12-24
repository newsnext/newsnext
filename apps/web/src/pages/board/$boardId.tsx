import { useParams, useSearch } from "@tanstack/solid-router"
import { createEffect, createMemo } from "solid-js"
import { BoardView } from "@/components/board-view"
import { handleThemeSwitch } from "@/lib/appearance/theme"
import { applicationData } from "@/store/board"
import { setCurrentBoardId as storeSetCurrentBoardId } from "@/store/settings"

export function BoardIdComponent() {
  const routeParams = useParams({ from: "/board/$boardId" })
  const routeSearch = useSearch({ from: "/board/$boardId" })
  const setCurrentBoardId = storeSetCurrentBoardId
  const boardId = () => routeParams().boardId
  const board = createMemo(() => applicationData().boards[boardId()])
  createEffect(() => ({ name: board()?.name, color: board()?.color }), ({ name, color }) => {
    document.title = name ? `NewsNext | ${name}` : "NewsNext"
    if (color)
      handleThemeSwitch(color)
    return () => {
      document.title = "NewsNext"
    }
  })
  createEffect(() => [boardId(), Boolean(board()), setCurrentBoardId] as const, ([currentBoardId, exists, currentSetCurrentBoardId]) => {
    if (exists) {
      currentSetCurrentBoardId(currentBoardId)
    }
  })
  return (
    <>
      {!board()
        ? (
            <div class="flex min-h-[50vh] items-center justify-center text-sm text-muted-foreground">
              Board not found.
            </div>
          )
        : <BoardView boardId={boardId()} layer={routeSearch().layer ?? board()!.layer} />}
    </>
  )
}
