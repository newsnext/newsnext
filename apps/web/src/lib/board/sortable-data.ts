const sortableDataKey = Symbol("sortable-data")
export type SortableKind = "card" | "widget"
interface SortableData {
  kind: SortableKind
  boardId?: string
  liveWidgetId?: string
  [key: string]: unknown
  [key: symbol]: unknown
  [sortableDataKey]: true
  id: string
  cardId: string
}
export function getSortableData(input: {
  id: string
  cardId: string
  kind?: SortableKind
  boardId?: string
  liveWidgetId?: string
}): SortableData {
  return {
    [sortableDataKey]: true,
    get kind() {
      return input.kind ?? "card"
    },
    get boardId() {
      return input.boardId
    },
    get liveWidgetId() {
      return input.liveWidgetId
    },
    get id() {
      return input.id
    },
    get cardId() {
      return input.cardId
    },
  }
}
export function isSortableData(data: Record<string | symbol, unknown>, kind: SortableKind = "card"): data is SortableData {
  return data[sortableDataKey] === true
    && data.kind === kind
    && typeof data.id === "string"
    && typeof data.cardId === "string"
}
export type SortableRemovalTarget = {
  kind: "card"
  cardId: string
} | {
  kind: "widget"
  boardId: string
  liveWidgetId: string
}
export function getSortableRemovalTarget(data: Record<string | symbol, unknown>): SortableRemovalTarget | undefined {
  if (isSortableData(data)) {
    return {
      kind: "card",
      cardId: data.id,
    }
  }
  if (isSortableData(data, "widget")
    && typeof data.boardId === "string" && data.boardId.length > 0
    && typeof data.liveWidgetId === "string" && data.liveWidgetId.length > 0) {
    return {
      kind: "widget",
      boardId: data.boardId,
      liveWidgetId: data.liveWidgetId,
    }
  }
  return undefined
}
