import type { Board, BoardLayer } from "@newsnext/sdk/models"
import type { Color } from "@newsnext/shared/theme"

export const DEFAULT_BOARD_COLOR: Color = "red"
export const DEFAULT_BOARD_LAYER: BoardLayer = "now"

export type { Board, BoardLayer, LiveWidget, LiveWidgetLayout } from "@newsnext/sdk/models"

export function getAdjacentBoardId(
  boards: readonly Pick<Board, "id">[],
  currentBoardId: string,
  offset: -1 | 1,
): string | undefined {
  if (boards.length < 2) return undefined
  const currentIndex = boards.findIndex(board => board.id === currentBoardId)
  if (currentIndex === -1) return undefined
  return boards[(currentIndex + offset + boards.length) % boards.length]?.id
}
