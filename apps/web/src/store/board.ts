import type { Board, BoardCreateInput } from "../lib/board"
import type { LiveCard, LiveCardPatch } from "../lib/feed"
import { getApplicationBoards } from "@newsnext/application/application/index"
import { actions } from "../lib/actions"
import { applicationState } from "./daemon-state"
import { currentBoardId } from "./settings"

export const applicationData = () => applicationState().data
export const boards = () => getApplicationBoards(applicationData())
export const currentBoard = () => {
  const selectedId = currentBoardId()
  return boards().find(board => board.id === selectedId)
}
export const createLiveCard = (input: {
  boardId: string
  browserConnectionId?: string
  metadata?: LiveCard["metadata"]
  patch: LiveCardPatch
  feedId: string
}) => actions.liveCard.create(input)
export const createBoard = (input: BoardCreateInput) => (actions.board.create({
  autoCollection: input.autoCollection,
  color: input.color,
  layer: input.layer,
  name: input.name,
}))
export const createBoardFromOpml = (xml: string) => (actions.board.importOpml({ xml }))
export const updateBoard = async (board: Board) => {
  await actions.board.update({
    boardId: board.id,
    autoCollection: board.autoCollection,
    color: board.color,
    layer: board.layer,
    name: board.name,
  })
}
type DeleteBoardInput = {
  boardId: string
  mode: "delete"
} | {
  boardId: string
  mode: "transfer"
  targetBoardId: string
}
export const deleteBoard = (input: DeleteBoardInput) => (input.mode === "delete"
  ? actions.board.delete({ boardId: input.boardId, deleteLiveCards: true })
  : actions.board.delete({ boardId: input.boardId, targetBoardId: input.targetBoardId }))
