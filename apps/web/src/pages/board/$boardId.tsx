import { createEffect } from "solid-js"
import { BoardView } from "@/components/board-view"
import { useBoardRoute } from "@/hooks/use-board-route"
import { handleThemeSwitch } from "@/lib/appearance/theme"
import { rememberBoardId } from "@/store/settings"
import { BoardRedirect } from "../index"

export function BoardIdComponent() {
  const { boardId, board, layer } = useBoardRoute()
  createEffect(() => ({ name: board()?.name, color: board()?.color }), ({ name, color }) => {
    document.title = name ? `NewsNext | ${name}` : "NewsNext"
    if (color)
      handleThemeSwitch(color)
    return () => {
      document.title = "NewsNext"
    }
  })
  createEffect(() => board() && boardId(), (id) => {
    if (id) rememberBoardId(id)
  })
  return (
    <>
      {board() ? <BoardView boardId={boardId()} layer={layer()} /> : boardId() && <BoardRedirect />}
    </>
  )
}
