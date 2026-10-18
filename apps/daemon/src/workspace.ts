import type { Workspace, WorkspaceLiveCard } from "@newsnext/internal-contracts/native-protocol"
import { workspaceSchema } from "@newsnext/internal-contracts/native-protocol"
import { AppError } from "./errors.ts"
import { parseNative } from "./native-validation.ts"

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
