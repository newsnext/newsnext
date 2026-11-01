import { useParams, useSearch } from "@tanstack/solid-router"
import { createEffect, createMemo } from "solid-js"
import { BoardView } from "@/components/board-view"
import { useDesktopReady } from "@/hooks/use-desktop-ready"
import { handleThemeSwitch } from "@/lib/utils/swith-theme"
import { boards as storeBoards } from "@/store/board"
import { setCurrentBoardId as storeSetCurrentBoardId } from "@/store/settings"

export function BoardIdComponent() {
  const routeParams = useParams({ from: "/board/$boardId" })
  const routeSearch = useSearch({ from: "/board/$boardId" })
  const boards = storeBoards
  const setCurrentBoardId = storeSetCurrentBoardId
  const board = createMemo(() => boards().find(board => board.id === routeParams().boardId))
  useDesktopReady(() => !board())
  createEffect(() => ({ name: board()?.name, color: board()?.color }), ({ name, color }) => {
    document.title = name ? `NewsNext | ${name}` : "NewsNext"
    if (color)
      handleThemeSwitch(color)
    return () => {
      document.title = "NewsNext"
    }
  })
  createEffect(() => [routeParams().boardId, Boolean(board()), setCurrentBoardId] as const, ([currentBoardId, exists, currentSetCurrentBoardId]) => {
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
        : <BoardView board={board()!} layer={routeSearch().layer ?? board()!.layer} />}
    </>
  )
}
