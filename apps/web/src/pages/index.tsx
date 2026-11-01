import { Navigate, useSearch } from "@tanstack/solid-router"
import { createMemo } from "solid-js"
import { useDesktopReady } from "@/hooks/use-desktop-ready"
import { boards as storeBoards } from "@/store/board"
import { currentBoardId as storeCurrentBoardId, defaultBoardId as storeDefaultBoardId } from "@/store/settings"

export function IndexComponent() {
  const routeSearch = useSearch({ from: "/" })
  const currentBoardId = storeCurrentBoardId
  const defaultBoardId = storeDefaultBoardId
  const boards = storeBoards
  const preferredBoardId = createMemo(() => defaultBoardId() ?? currentBoardId())
  const boardId = createMemo(() => boards().some(board => board.id === preferredBoardId())
    ? preferredBoardId()
    : boards()[0]?.id)
  useDesktopReady(() => !boardId())
  return (
    <>
      {boardId()
        ? <Navigate to="/board/$boardId" params={{ boardId: boardId()! }} search={{ layer: routeSearch().layer }} replace />
        : null}
    </>
  )
}
