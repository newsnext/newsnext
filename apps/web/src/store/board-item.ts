import type { BoardItemTarget } from "@/lib/board/board-item"
import { actions } from "@/lib/actions"

export function moveBoardItem(item: BoardItemTarget, boardId: string) {
  return item.kind === "card"
    ? actions.liveCard.move({ cardId: item.id, targetBoardId: boardId })
    : actions.liveWidget.move({ liveWidgetId: item.id, targetBoardId: boardId })
}

export function deleteBoardItem(item: BoardItemTarget) {
  return item.kind === "card"
    ? actions.liveCard.delete({ cardId: item.id })
    : actions.liveWidget.delete({ liveWidgetId: item.id })
}
