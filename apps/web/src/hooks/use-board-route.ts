import type { BoardLayer } from "@/lib/board"
import { getRouteApi, useNavigate } from "@tanstack/solid-router"
import { createMemo } from "solid-js"
import { DEFAULT_BOARD_LAYER } from "@/lib/board"
import { applicationData } from "@/store/board"

export function useBoardRoute() {
  const route = getRouteApi("/_boards/board/$boardId")
  // The shared Header also renders at / while the index selects a Board.
  const params = route.useParams({ shouldThrow: false })
  const search = route.useSearch({ shouldThrow: false })
  const boardId = createMemo(() => params()?.boardId ?? "")
  const board = createMemo(() => {
    const id = boardId()
    const records = applicationData().boards
    return Object.hasOwn(records, id) ? records[id] : undefined
  })
  const explicitLayer = () => search()?.layer
  const layer = () => explicitLayer() ?? board()?.layer ?? DEFAULT_BOARD_LAYER
  return { boardId, board, explicitLayer, layer }
}

// A layer change updates the current history entry, so Back returns to the previous Board.
export function useSwitchBoardLayer() {
  const navigate = useNavigate()
  return (boardId: string, layer: BoardLayer) =>
    navigate({ to: "/board/$boardId", params: { boardId }, search: { layer }, replace: true })
}
