import type { Workspace, WorkspaceLiveCard, WorkspacePatch } from "../vendor/native-protocol.ts"
import { workspaceSchema } from "../vendor/native-protocol.ts"
import { AppError } from "./errors.ts"
import { parseNative } from "./validation.ts"

export function emptyWorkspace(): Workspace {
  return { revision: 0, updatedAt: 0, boardOrder: [], boards: {}, liveCards: {}, liveWidgets: {}, settings: "" }
}
export function validateWorkspace(input: unknown): Workspace {
  const ws = parseNative(workspaceSchema, input)
  const fail = (message: string): never => {
    throw new AppError("WORKSPACE_INVALID_DATA", message)
  }
  if (new Set(ws.boardOrder).size !== ws.boardOrder.length || ws.boardOrder.length !== Object.keys(ws.boards).length || ws.boardOrder.some(id => !Object.hasOwn(ws.boards, id))) fail("Boards require unique IDs and complete order")
  for (const [id, card] of Object.entries(ws.liveCards)) {
    if (!id || card.cardId !== id || !card.workerId) fail("LiveCard identity is invalid")
  }
  const cards = new Set<string>()
  const widgets = new Set<string>()
  for (const [id, board] of Object.entries(ws.boards)) {
    if (!id || board.id !== id || !board.name) fail("Board identity is invalid")
    for (const cardId of board.nowLayer.liveCards) {
      if (!ws.liveCards[cardId] || cards.has(cardId)) fail("Each LiveCard must belong to exactly one Board")
      cards.add(cardId)
    }
    for (const widgetId of board.nextLayer.liveWidgets) {
      const widget = ws.liveWidgets[widgetId]
      if (!widget || widget.liveWidgetId !== widgetId || !widget.insightId || widgets.has(widgetId)) fail("LiveWidget identity is invalid")
      if (widget!.dataScope.type === "cards" && widget!.dataScope.cardIds.some(id => !board.nowLayer.liveCards.includes(id))) fail("LiveWidget scope must reference its Board LiveCards")
      widgets.add(widgetId)
    }
  }
  if (cards.size !== Object.keys(ws.liveCards).length || widgets.size !== Object.keys(ws.liveWidgets).length) fail("All cards and widgets must belong to a Board")
  const result = structuredClone(ws)
  for (const card of Object.values(result.liveCards)) card.provider ??= null
  return result
}
export function applyWorkspacePatch(current: Workspace, patch: WorkspacePatch): Workspace {
  if (patch.expectedRevision !== current.revision) throw new AppError("WORKSPACE_CONFLICT", `workspace revision conflict; expected ${patch.expectedRevision}, current ${current.revision}`)
  if (patch.updatedAt <= current.updatedAt) throw new AppError("WORKSPACE_INVALID_DATA", "Update time must advance")
  function merge<T>(existing: Record<string, T>, updates: Record<string, T>, ids: string[]): Record<string, T> {
    const required = new Set(ids)
    if (required.size !== ids.length || required.has("") || Object.keys(updates).some(id => !required.has(id))) throw new AppError("WORKSPACE_INVALID_DATA", "Patch contains invalid entity IDs")
    const result: Record<string, T> = Object.create(null)
    for (const id of ids) {
      const value = updates[id] ?? existing[id]
      if (!value) throw new AppError("WORKSPACE_INVALID_DATA", `Missing entity: ${id}`)
      result[id] = value
    }
    return result
  }
  const boards = merge(current.boards, patch.boards, patch.boardOrder)
  return validateWorkspace({ revision: current.revision + 1, updatedAt: patch.updatedAt, boardOrder: patch.boardOrder, boards, liveCards: merge(current.liveCards, patch.liveCards, Object.values(boards).flatMap(board => board.nowLayer.liveCards)), liveWidgets: merge(current.liveWidgets, patch.liveWidgets, Object.values(boards).flatMap(board => board.nextLayer.liveWidgets)), settings: patch.settings })
}
export function scopedCards(ws: Workspace, boardIds: string[] = [], cardIds: string[] = []): WorkspaceLiveCard[] {
  const ids: string[] = []
  for (const id of boardIds.length || cardIds.length ? boardIds : ws.boardOrder) {
    if (!ws.boards[id]) throw new AppError("INVALID_PARAMS", `Unknown Board: ${id}`, -32602)
    ids.push(...ws.boards[id]!.nowLayer.liveCards)
  }
  ids.push(...(boardIds.length || cardIds.length ? cardIds : Object.keys(ws.liveCards).sort()))
  return [...new Set(ids)].map((id) => {
    const card = ws.liveCards[id]
    if (!card) throw new AppError("INVALID_PARAMS", `Unknown LiveCard: ${id}`, -32602)
    return card
  })
}
