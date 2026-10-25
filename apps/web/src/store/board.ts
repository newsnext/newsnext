import type { ApplicationData } from "@newsnext/application/application/index"
import type { Board, BoardCreateInput } from "../lib/board"
import type { LiveCard, LiveCardPatch } from "../lib/feed"
import type { OpmlImport } from "../lib/opml"
import { getApplicationBoards, getApplicationLiveCards } from "@newsnext/application/application/index"
import { atom } from "jotai"
import { atomWithStorage, selectAtom, splitAtom } from "jotai/utils"
import { actions } from "../lib/actions"
import {
  DEFAULT_BOARD_LAYER,
} from "../lib/board"
import { normalizeApplicationData, PERSISTED_DATA_SLICES } from "../lib/settings"
import { createDaemonStorage } from "./persisted-storage"
import { currentBoardIdAtom } from "./settings"

const applicationDataStorage = createDaemonStorage({
  defaultValue: () => normalizeApplicationData(undefined),
  key: PERSISTED_DATA_SLICES.application.key,
  normalize: normalizeApplicationData,
  readOnly: true,
})

const persistedApplicationDataAtom = atomWithStorage<ApplicationData>(
  PERSISTED_DATA_SLICES.application.key,
  normalizeApplicationData(undefined),
  applicationDataStorage,
  // getOnInit reads storage synchronously on init; awaiting initialize() alone still misses updates before subscribe.
  { getOnInit: true },
)
export const applicationDataAtom = atom(get => get(persistedApplicationDataAtom))

let liveCardViewCache = new Map<string, { stored: ApplicationData["liveCards"][string], value: LiveCard }>()

function selectLiveCards(data: ApplicationData): LiveCard[] {
  const nextCache = new Map<string, { stored: ApplicationData["liveCards"][string], value: LiveCard }>()
  const values = getApplicationLiveCards(data).map((value) => {
    const stored = data.liveCards[value.cardId]!
    const cached = liveCardViewCache.get(value.cardId)
    const selected = cached?.stored === stored ? cached.value : value
    nextCache.set(value.cardId, { stored, value: selected })
    return selected
  })
  liveCardViewCache = nextCache
  return values
}

export async function initializeApplicationDataStorage(): Promise<void> {
  await applicationDataStorage.initialize()
}

export const boardsAtom = selectAtom(applicationDataAtom, getApplicationBoards)
export const currentBoardAtom = atom((get) => {
  const currentBoardId = get(currentBoardIdAtom)
  return get(boardsAtom).find(board => board.id === currentBoardId)
})
export const liveCardsAtom = selectAtom(
  applicationDataAtom,
  selectLiveCards,
  (current, next) => current.length === next.length && current.every((card, index) => card === next[index]),
)
// Each LiveCard subscribes to its own item atom keyed by cardId, so edits stay local.
export const liveCardAtomsAtom = splitAtom(liveCardsAtom, card => card.cardId)

export const setNowLayerManualOrderAtom = atom(null, async (_get, _set, input: {
  boardId: string
  liveCards: string[]
}) => {
  await actions.nowLayer.setManualOrder({
    boardId: input.boardId,
    liveCards: input.liveCards,
  })
})

export const createLiveCardAtom = atom(null, (_get, _set, input: {
  boardId: string
  initialMetadata?: LiveCard["initialMetadata"]
  patch: LiveCardPatch
  feedId: string
}) => actions.liveCard.create(input))

export const setLiveCardPatchAtom = atom(null, (_get, _set, input: {
  cardId: string
  patch: LiveCardPatch
}) => actions.liveCard.configure(input))

export const deleteLiveCardAtom = atom(null, (_get, _set, cardId: string) => (
  actions.liveCard.delete({ cardId })
))

export const createBoardAtom = atom(null, (_get, _set, input: BoardCreateInput) => (
  actions.board.create({
    color: input.color,
    layer: input.layer,
    name: input.name,
  })
))

export const createBoardFromOpmlAtom = atom(null, (_get, _set, input: OpmlImport) => (
  actions.board.create({
    liveCards: input.feeds.map(feed => ({
      feedId: "rss:feed",
      ...(feed.title ? { initialMetadata: { title: [{ name: feed.title }] } } : {}),
      patch: {
        params: { url: feed.url },
      },
    })),
    color: "orange",
    layer: DEFAULT_BOARD_LAYER,
    name: input.title,
  })
))

export const updateBoardAtom = atom(null, async (_get, _set, board: Board) => {
  await actions.board.update({
    boardId: board.id,
    color: board.color,
    layer: board.layer,
    name: board.name,
  })
})

type DeleteBoardInput
  = | { boardId: string, mode: "delete" }
    | { boardId: string, mode: "transfer", targetBoardId: string }

export const deleteBoardAtom = atom(null, (_get, _set, input: DeleteBoardInput) => (
  input.mode === "delete"
    ? actions.board.delete({ boardId: input.boardId, deleteLiveCards: true })
    : actions.board.delete({ boardId: input.boardId, targetBoardId: input.targetBoardId })
))

export const moveLiveCardAtom = atom(null, (_get, _set, input: {
  boardId: string
  cardId: string
}) => actions.liveCard.move(input))

export const resetLiveCardParamsAtom = atom(null, (get, _set, cardId: string) => {
  const card = get(liveCardsAtom).find(candidate => candidate.cardId === cardId)
  if (!card || Object.keys(card.patch.params ?? {}).length === 0) return
  return actions.liveCard.resetParams({ cardId })
})
