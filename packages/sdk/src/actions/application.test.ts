import type { ActionResult } from "./index.js"
import * as Value from "typebox/value"
import { describe, expect, it } from "bun:test"
import { applicationActionContracts } from "./application.js"
import { actionContracts } from "./index.js"

describe("catalog results", () => {
  const identity = { title: "Demo", color: "slate", baseUrl: "https://example.test/" } as const
  const feed = {
    id: "demo:latest",
    version: 2,
    source: identity,
    metadata: { title: ["Latest"], type: "ranking" },
    network: [{ host: "example.test", methods: ["GET"] }],
    params: { q: { type: "text", title: "Search", default: "" } },
    radar: [{
      id: "page",
      match: { hosts: ["example.test"] },
      patch: { metadata: { title: { select: "h1", transform: "first_line" } } },
    }],
  } satisfies ActionResult<"feed.get">
  const source = { ...identity, id: "demo", feeds: [feed] } satisfies ActionResult<"source.get">

  it("describes the public models and resolves local references in every result", () => {
    expect(Value.Check(actionContracts["feed.get"].result, feed)).toBe(true)
    expect(Value.Check(actionContracts["source.get"].result, source)).toBe(true)
    const listing = { id: feed.id, name: "Latest", source: identity, version: 2, metadata: feed.metadata } satisfies ActionResult<"feed.list">[number]
    const summary = { ...identity, id: source.id, feedIds: [feed.id] } satisfies ActionResult<"source.list">[number]
    expect(Value.Check(actionContracts["feed.list"].result, [listing])).toBe(true)
    expect(Value.Check(actionContracts["source.list"].result, [summary])).toBe(true)
    expect(Value.Check(actionContracts["feed.list"].result, [feed])).toBe(false)
    expect(Value.Check(actionContracts["source.list"].result, [source])).toBe(false)
  })

  it("rejects missing fields, loader input and invalid nested descriptors", () => {
    const badRule = { ...feed.radar[0], patch: { metadata: { title: { transform: "unknown" } } } }
    for (const value of [42, null, {}, { ...feed, id: "latest" }, { ...feed, source: {} }, { ...feed, metadata: { title: "unnormalized" } }, { ...feed, network: [{}] }, { ...feed, params: { q: {} } }, { ...feed, loader: {} }, { ...feed, radar: [badRule] }]) {
      expect(Value.Check(actionContracts["feed.get"].result, value)).toBe(false)
      expect(Value.Check(actionContracts["feed.list"].result, [value])).toBe(false)
      expect(Value.Check(actionContracts["source.get"].result, { ...source, feeds: [value] })).toBe(false)
      expect(Value.Check(actionContracts["source.list"].result, [{ ...source, feeds: [value] }])).toBe(false)
    }
    expect(Value.Check(actionContracts["source.get"].result, {})).toBe(false)
    expect(Value.Check(actionContracts["source.list"].result, [null])).toBe(false)
  })
})

const getBoard = applicationActionContracts.find(contract => contract.name === "board.get")
if (!getBoard) throw new Error("board.get contract is missing")

const card = {
  id: "card",
  boardId: "board",
  createdAt: 1,
  feedId: "test:feed",
  historyScopeId: "daemon",
  params: { custom: { value: 1 } },
  metadata: { desc: "Custom" },
  source: { title: "Test", color: "blue" },
}
const widget = {
  id: "widget",
  boardId: "board",
  widgetId: "test",
  createdAt: 1,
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
    const { id, name, color, layer } = board
    expect(Value.Check(actionContracts["board.list"].result, [{ id, name, color, layer, cardIds: [card.id], liveWidgetIds: [widget.id] }])).toBe(true)
    expect(Value.Check(actionContracts["board.list"].result, [board])).toBe(false)
  })

  it("rejects undeclared result fields at the Board, LiveCard and Widget boundaries", () => {
    for (const value of [
      { ...board, obsolete: true },
      { ...board, nowLayer: { ...board.nowLayer, workerId: "old" } },
      { ...board, nowLayer: { liveCards: [{ ...card, workerId: "old" }] } },
      { ...board, nowLayer: { liveCards: [{ ...card, source: { ...card.source, workerId: "old" } }] } },
      { ...board, nowLayer: { liveCards: [{ ...card, metadata: { annotation: "old" } }] } },
      { ...board, nextLayer: { liveWidgets: [{ ...widget, liveWidgetId: "redundant" }] } },
      { ...board, nextLayer: { liveWidgets: [{ ...widget, layout: { ...widget.layout, x: 0 } }] } },
    ]) {
      expect(Value.Check(getBoard.result, value)).toBe(false)
    }
  })
})

describe("board automatic collection", () => {
  const update = applicationActionContracts.find(contract => contract.name === "board.update")!
  it("allows collection-only updates and validates the interval", () => {
    const input = { boardId: "board", autoCollection: { enabled: false, intervalMs: 600_000 } }
    expect(Value.Check(update.params, input)).toBe(true)
    expect(Value.Check(update.params, { boardId: "board" })).toBe(false)
    expect(Value.Check(getBoard.result, { ...board, autoCollection: input.autoCollection })).toBe(true)
    for (const intervalMs of [0, 59_999, 86_400_001, 60_000.5]) {
      expect(Value.Check(update.params, { ...input, autoCollection: { enabled: true, intervalMs } })).toBe(false)
    }
  })
})
