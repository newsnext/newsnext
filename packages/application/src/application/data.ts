import type { ApplicationData, Board, LiveCard, LiveWidget, StoredBoard, StoredLiveCard, StoredLiveWidget } from "@newsnext/sdk/models"
import { APPLICATION_DATA_VERSION } from "@newsnext/sdk/models"

export type { ApplicationData } from "@newsnext/sdk/models"

// Durable entities are keyed by ID. Arrays are assembled only at query/transport boundaries.
export function createEmptyApplicationData(): ApplicationData {
  return {
    version: APPLICATION_DATA_VERSION,
    boardOrder: [],
    boards: {},
    liveCards: {},
    liveWidgets: {},
  }
}

export function getApplicationLiveCards(data: ApplicationData): LiveCard[] {
  return data.boardOrder.flatMap(boardId => data.boards[boardId]?.nowLayer.liveCards.flatMap((cardId) => {
    const card = data.liveCards[cardId]
    return card ? [toLiveCard(cardId, card)] : []
  }) ?? [])
}

export function getApplicationBoards(data: ApplicationData): Board[] {
  return data.boardOrder.flatMap((boardId) => {
    const board = data.boards[boardId]
    return board ? [toBoard(data, boardId, board)] : []
  })
}

function getStoredBoard(data: ApplicationData, boardId: string): StoredBoard {
  const board = data.boards[boardId]
  if (!board) throw new Error(`Board '${boardId}' not found`)
  return board
}

export function toBoard(data: ApplicationData, boardId: string, board = getStoredBoard(data, boardId)): Board {
  return {
    autoCollection: board.autoCollection,
    color: board.color,
    createdAt: board.createdAt,
    id: boardId,
    layer: board.layer,
    name: board.name,
    nowLayer: {
      liveCards: board.nowLayer.liveCards.flatMap((cardId) => {
        const card = data.liveCards[cardId]
        return card ? [toLiveCard(cardId, card)] : []
      }),
    },
    nextLayer: {
      liveWidgets: board.nextLayer.liveWidgets.flatMap((liveWidgetId) => {
        const widget = data.liveWidgets[liveWidgetId]
        return widget ? [toLiveWidget(liveWidgetId, widget)] : []
      }),
    },
  }
}

export function toLiveCard(cardId: string, card: StoredLiveCard): LiveCard {
  return { cardId, ...card }
}

function toLiveWidget(liveWidgetId: string, widget: StoredLiveWidget): LiveWidget {
  return { liveWidgetId, ...widget }
}
