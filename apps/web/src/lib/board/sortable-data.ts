import type { BoardItemKind, BoardItemTarget } from "./board-item"

const sortableDataKey = Symbol("sortable-data")

export interface SortableData<Kind extends BoardItemKind = BoardItemKind> extends BoardItemTarget<Kind>, Record<string | symbol, unknown> {
  [sortableDataKey]: true
  contextId: string
  signal: AbortSignal
}

export function getSortableData(target: BoardItemTarget, contextId: string, signal: AbortSignal): SortableData {
  return { ...target, contextId, signal, [sortableDataKey]: true }
}

export function isSortableData<Kind extends BoardItemKind>(data: Record<string | symbol, unknown>, kind: Kind): data is SortableData<Kind> {
  return data[sortableDataKey] === true
    && data.kind === kind
    && data.signal instanceof AbortSignal && !data.signal.aborted
    && typeof data.contextId === "string" && data.contextId.length > 0
    && typeof data.id === "string" && data.id.length > 0
    && typeof data.boardId === "string" && data.boardId.length > 0
}

export function getSortableTarget(data: Record<string | symbol, unknown>): SortableData | undefined {
  if (isSortableData(data, "card") || isSortableData(data, "widget"))
    return data
}
