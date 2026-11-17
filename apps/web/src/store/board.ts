import type { Board, BoardCreateInput } from "../lib/board"
import type { LiveCard, LiveCardPatch } from "../lib/feed"
import { getApplicationBoards, getApplicationLiveCards } from "@newsnext/application/application/index"
import { actions } from "../lib/actions"
import { applicationState } from "./daemon-state"
import { currentBoardId } from "./settings"

export const applicationData = () => applicationState().data
export const boards = () => getApplicationBoards(applicationData())
export const currentBoard = () => {
  const selectedId = currentBoardId()
  return boards().find(board => board.id === selectedId)
}
export const liveCards = () => getApplicationLiveCards(applicationData())
export const setNowLayerManualOrder = async (input: {
  boardId: string
  liveCards: string[]
}) => {
  await actions.nowLayer.setManualOrder({
    boardId: input.boardId,
    liveCards: input.liveCards,
  })
}
export const createLiveCard = (input: {
  boardId: string
  initialMetadata?: LiveCard["initialMetadata"]
  patch: LiveCardPatch
  feedId: string
}) => actions.liveCard.create(input)
export const setLiveCardPatch = (input: {
  cardId: string
  patch: LiveCardPatch
}) => actions.liveCard.configure(input)
export const deleteLiveCard = (cardId: string) => (actions.liveCard.delete({ cardId }))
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
export const moveLiveCard = (input: {
  boardId: string
  cardId: string
}) => actions.liveCard.move(input)
export const resetLiveCardParams = (cardId: string) => {
  const card = liveCards().find(candidate => candidate.cardId === cardId)
  if (!card || Object.keys(card.patch.params ?? {}).length === 0)
    return
  return actions.liveCard.resetParams({ cardId })
}
