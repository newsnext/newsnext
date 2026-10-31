import type { ApplicationData, Board, LiveCard, LiveWidget, StoredBoard, StoredLiveCard, StoredLiveWidget } from "@newsnext/sdk/models"
import { APPLICATION_DATA_VERSION } from "@newsnext/sdk/models"
import { DEFAULT_BOARD_COLOR, DEFAULT_BOARD_LAYER, INITIAL_BOARD_NAME } from "../board/board"
import { createId } from "../id"

export { APPLICATION_DATA_VERSION } from "@newsnext/sdk/models"
export type { ApplicationData } from "@newsnext/sdk/models"

// Durable entities are keyed by ID. Arrays are assembled only at query/transport boundaries.
export interface InitialApplicationDataOptions {
  boardId?: string
  boardName?: string
  createdAt?: number
}

export function createEmptyApplicationData(): ApplicationData {
  return {
    version: APPLICATION_DATA_VERSION,
    boardOrder: [],
    boards: {},
    liveCards: {},
    liveWidgets: {},
  }
}

export function createInitialApplicationData(
  options: InitialApplicationDataOptions = {},
): ApplicationData {
  const {
    boardId = createId(),
    boardName = INITIAL_BOARD_NAME,
    createdAt = Date.now(),
  } = options
  return {
    version: APPLICATION_DATA_VERSION,
    boardOrder: [boardId],
    boards: {
      [boardId]: {
        color: DEFAULT_BOARD_COLOR,
        createdAt,
        layer: DEFAULT_BOARD_LAYER,
        name: boardName,
        nowLayer: { liveCards: [] },
        nextLayer: { liveWidgets: [] },
      },
    },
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

export function getApplicationLiveWidgets(data: ApplicationData): Array<LiveWidget & { boardId: string }> {
  return data.boardOrder.flatMap(boardId => data.boards[boardId]?.nextLayer.liveWidgets.flatMap((liveWidgetId) => {
    const widget = data.liveWidgets[liveWidgetId]
    return widget ? [{ ...toLiveWidget(liveWidgetId, widget), boardId }] : []
  }) ?? [])
}

export function getStoredBoard(data: ApplicationData, boardId: string): StoredBoard {
  const board = data.boards[boardId]
  if (!board) throw new Error(`Board '${boardId}' not found`)
  return board
}

export function toBoard(data: ApplicationData, boardId: string, board = getStoredBoard(data, boardId)): Board {
  return {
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

export function toLiveWidget(liveWidgetId: string, widget: StoredLiveWidget): LiveWidget {
  return { liveWidgetId, ...widget }
}

export function ensureApplicationDataIntegrity(
  data: ApplicationData,
  options: InitialApplicationDataOptions = {},
): ApplicationData {
  const initialized = Object.keys(data.boards).length > 0
    ? data
    : createInitialApplicationData(options)
  return initialized
}

/** Validate relationships on the canonical model before a mutation is persisted. */
export function assertApplicationDataIntegrity(data: ApplicationData): void {
  if (data.version !== APPLICATION_DATA_VERSION) throw new Error("Unsupported Application data version")
  if (new Set(data.boardOrder).size !== data.boardOrder.length || data.boardOrder.length !== Object.keys(data.boards).length || data.boardOrder.some(id => !id || !Object.hasOwn(data.boards, id))) {
    throw new Error("Boards require unique IDs and complete order")
  }
  const timestamp = (value: number) => Number.isSafeInteger(value) && value >= 0
  for (const [id, card] of Object.entries(data.liveCards)) {
    if (!id || !card.historyScopeId || !card.feedId || !timestamp(card.createdAt) || !card.patch || typeof card.patch !== "object" || Array.isArray(card.patch)) throw new Error("LiveCard identity is invalid")
  }
  const cards = new Set<string>()
  const widgets = new Set<string>()
  for (const [id, board] of Object.entries(data.boards)) {
    if (!id || !board.name || !timestamp(board.createdAt) || !["now", "next"].includes(board.layer)) throw new Error("Board identity is invalid")
    const boardCards = new Set(board.nowLayer.liveCards)
    for (const cardId of board.nowLayer.liveCards) {
      if (!Object.hasOwn(data.liveCards, cardId) || cards.has(cardId)) throw new Error("Each LiveCard must belong to exactly one Board")
      cards.add(cardId)
    }
    for (const widgetId of board.nextLayer.liveWidgets) {
      if (!Object.hasOwn(data.liveWidgets, widgetId) || widgets.has(widgetId)) throw new Error("Each LiveWidget must belong to exactly one Board")
      const widget = data.liveWidgets[widgetId]!
      if (!widgetId || !widget.insightId || !Number.isSafeInteger(widget.layout.width) || widget.layout.width < 0 || !Number.isSafeInteger(widget.layout.height) || widget.layout.height < 0) throw new Error("LiveWidget identity is invalid")
      if (widget.dataScope.type === "cards") {
        if (new Set(widget.dataScope.cardIds).size !== widget.dataScope.cardIds.length || widget.dataScope.cardIds.some(id => !boardCards.has(id))) throw new Error("LiveWidget scope must reference its Board LiveCards")
      } else if (widget.dataScope.type !== "board") {
        throw new Error("Invalid LiveWidget scope")
      }
      widgets.add(widgetId)
    }
  }
  if (cards.size !== Object.keys(data.liveCards).length || widgets.size !== Object.keys(data.liveWidgets).length) throw new Error("All cards and widgets must belong to a Board")
}

export function getScopedApplicationLiveCards(data: ApplicationData, boardIds: string[] = [], cardIds: string[] = []): LiveCard[] {
  const ids: string[] = []
  for (const id of boardIds.length || cardIds.length ? boardIds : data.boardOrder) {
    if (!Object.hasOwn(data.boards, id)) throw new Error(`Unknown Board: ${id}`)
    ids.push(...data.boards[id]!.nowLayer.liveCards)
  }
  ids.push(...cardIds)
  return [...new Set(ids)].map((id) => {
    if (!Object.hasOwn(data.liveCards, id)) throw new Error(`Unknown LiveCard: ${id}`)
    return toLiveCard(id, data.liveCards[id]!)
  })
}
