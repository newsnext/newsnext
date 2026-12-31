import type { ApplicationData, Board, LiveCard, LiveWidget, StoredBoard, StoredLiveCard, StoredLiveWidget } from "@newsnext/sdk/models"
import { APPLICATION_DATA_VERSION } from "@newsnext/sdk/models"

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

export function getApplicationBoards(data: ApplicationData): Board[] {
  return data.boardOrder.flatMap((boardId) => {
    const board = data.boards[boardId]
    return board ? [toBoard(data, boardId, board)] : []
  })
}

function toBoard(data: ApplicationData, boardId: string, board: StoredBoard): Board {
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
        return card ? [toLiveCard(boardId, cardId, card)] : []
      }),
    },
    nextLayer: {
      liveWidgets: board.nextLayer.liveWidgets.flatMap((liveWidgetId) => {
        const widget = data.liveWidgets[liveWidgetId]
        return widget ? [toLiveWidget(boardId, liveWidgetId, widget)] : []
      }),
    },
  }
}

export function toLiveCard(boardId: string, id: string, { patch, metadata, ...card }: StoredLiveCard): LiveCard {
  return { boardId, id, ...card, defaultMetadata: metadata, ...patch }
}

function toLiveWidget(boardId: string, id: string, { patch, ...widget }: StoredLiveWidget): LiveWidget {
  return { boardId, id, ...widget, ...patch }
}
