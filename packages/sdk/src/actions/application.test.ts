import Value from "typebox/value"
import { describe, expect, it } from "vitest"
import { applicationActionContracts } from "./application.js"

const getBoard = applicationActionContracts.find(contract => contract.name === "board.get")
if (!getBoard) throw new Error("board.get contract is missing")

const card = {
  cardId: "card",
  createdAt: 1,
  feedId: "test:feed",
  historyScopeId: "daemon",
  patch: { params: { custom: { value: 1 } }, metadata: { desc: "Custom" } },
  source: { title: "Test", color: "blue" },
}
const widget = {
  liveWidgetId: "widget",
  insightId: "test",
  dataScope: { type: "board" },
  layout: { width: 2, height: 2 },
}
const board = {
  id: "board",
  name: "Test",
  color: "blue",
  createdAt: 1,
  layer: "now",
  nowLayer: { liveCards: [card] },
  nextLayer: { liveWidgets: [widget] },
}

describe("application results", () => {
  it("accepts the current Board structure including authored parameter values", () => {
    expect(Value.Check(getBoard.result, board)).toBe(true)
  })

  it("rejects undeclared result fields at the Board, LiveCard and Widget boundaries", () => {
    for (const value of [
      { ...board, obsolete: true },
      { ...board, nowLayer: { ...board.nowLayer, workerId: "old" } },
      { ...board, nowLayer: { liveCards: [{ ...card, workerId: "old" }] } },
      { ...board, nowLayer: { liveCards: [{ ...card, source: { ...card.source, workerId: "old" } }] } },
      { ...board, nowLayer: { liveCards: [{ ...card, patch: { ...card.patch, metadata: { annotation: "old" } } }] } },
      { ...board, nextLayer: { liveWidgets: [{ ...widget, boardId: "redundant" }] } },
      { ...board, nextLayer: { liveWidgets: [{ ...widget, layout: { ...widget.layout, x: 0 } }] } },
    ]) {
      expect(Value.Check(getBoard.result, value)).toBe(false)
    }
  })
})
