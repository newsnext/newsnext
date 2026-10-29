import type { ApplicationData } from "./data"
import { describe, expect, it } from "vitest"
import { normalizeApplicationData } from "../settings/persisted-data"
import { getApplicationBoards } from "./data"
import { configureLiveCardMutation, configureLiveWidgetMutation, createBoardMutation, createLiveCardMutation, createLiveWidgetMutation, deleteBoardMutation, deleteLiveCardMutation, moveLiveCardMutation, moveLiveWidgetMutation, resetLiveCardMetadataMutation, resetLiveCardParamsMutation, setLiveWidgetLayoutsMutation, setNextLayerManualOrderMutation, setNowLayerManualOrderMutation, takeoverLiveCardMutation } from "./mutations"

const dependencies = { createId: () => "new", now: () => 100, workerId: "worker-a" }

function createData(): ApplicationData {
  return {
    version: 13,
    boardOrder: ["reading"],
    boards: { reading: { color: "blue", createdAt: 1, layer: "now", name: "Reading", nowLayer: { liveCards: ["one"] }, nextLayer: { liveWidgets: [] } } },
    liveCards: { one: { createdAt: 1, patch: {}, source: { color: "blue", title: "RSS" }, feedId: "rss:feed", workerId: "worker-a" } },
    liveWidgets: {},
  }
}

function withTarget(data = createData()): ApplicationData {
  return { ...data, boardOrder: [...data.boardOrder, "target"], boards: { ...data.boards, target: { color: "purple", createdAt: 2, layer: "now", name: "Target", nowLayer: { liveCards: [] }, nextLayer: { liveWidgets: [] } } } }
}

describe("application mutations", () => {
  it("preserves the input order when creating a Board with LiveCards", () => {
    let sequence = 0
    const urls = ["https://example.com/first", "https://example.com/second"]
    const created = createBoardMutation(createData(), {
      name: "Imported",
      liveCards: urls.map(url => ({ feedId: "rss:feed", source: { color: "orange" as const, title: "RSS" }, patch: { params: { url } } })),
    }, { ...dependencies, createId: () => `new-${sequence++}` }).data
    expect(getApplicationBoards(created).at(-1)?.nowLayer.liveCards.map(card => card.patch.params?.url)).toEqual(urls)
  })

  it("persists creation defaults separately from overrides and invalidates them when parameters change", () => {
    const initialMetadata = { title: [{ name: "Alice" }], description: "Discovered profile" }
    const created = createLiveCardMutation(createData(), {
      boardId: "reading",
      feedId: "test:user",
      source: { color: "blue", title: "Test" },
      initialMetadata,
      patch: { params: { username: "alice" }, metadata: { title: ["My title"] } },
    }, dependencies).data
    const restored = normalizeApplicationData(JSON.parse(JSON.stringify(created)))
    expect(restored.liveCards.new?.initialMetadata).toEqual(initialMetadata)
    expect(restored.liveCards.new?.patch.metadata).toEqual({ title: ["My title"] })
    const reset = resetLiveCardMetadataMutation(restored, { cardId: "new" }).data
    expect(reset.liveCards.new?.initialMetadata).toEqual(initialMetadata)
    expect(reset.liveCards.new?.patch.metadata).toEqual({})
    const unchanged = configureLiveCardMutation(reset, { cardId: "new", patch: { params: { username: "alice" }, metadata: { desc: "Custom" } } }).data
    expect(unchanged.liveCards.new?.initialMetadata).toEqual(initialMetadata)
    const changed = configureLiveCardMutation(unchanged, { cardId: "new", patch: { params: { username: "bob" } } }).data
    expect(changed.liveCards.new?.initialMetadata).toBeUndefined()
    expect(changed.liveCards.new?.patch.metadata).toEqual({ desc: "Custom" })
    expect(resetLiveCardParamsMutation(unchanged, { cardId: "new" }).data.liveCards.new?.initialMetadata).toBeUndefined()
  })

  it("takes over one card while keeping history stable across persistence and later takeovers", () => {
    const data = createData()
    data.liveCards.peer = { ...data.liveCards.one! }
    data.boards.reading!.nowLayer.liveCards.push("peer")
    const first = takeoverLiveCardMutation(data, { cardId: "one", expectedWorkerId: "worker-a", workerId: "worker-b" }).data
    expect(first.liveCards.one).toEqual({ ...data.liveCards.one, workerId: "worker-b", historyWorkerId: "worker-a" })
    expect(first.boards).toBe(data.boards)
    expect(first.liveCards.peer).toBe(data.liveCards.peer)
    expect(data.liveCards.one!.workerId).toBe("worker-a")
    const restored = normalizeApplicationData(JSON.parse(JSON.stringify(first)))
    const second = takeoverLiveCardMutation(restored, { cardId: "one", expectedWorkerId: "worker-b", workerId: "worker-c" }).data
    expect(second.liveCards.one).toMatchObject({ workerId: "worker-c", historyWorkerId: "worker-a" })
    expect(() => takeoverLiveCardMutation(second, { cardId: "one", expectedWorkerId: "worker-a", workerId: "worker-d" })).toThrow(/binding changed/)
    expect(() => takeoverLiveCardMutation(second, { cardId: "one", expectedWorkerId: "worker-c", workerId: "daemon" })).toThrow(/browser Worker/)
  })

  it("updates one LiveCard by ID without rebuilding Boards", () => {
    const data = createData()
    const result = configureLiveCardMutation(data, { cardId: "one", patch: { params: { limit: 5 } } }).data
    expect(result.boards).toBe(data.boards)
    expect(result.liveCards.one?.patch.params).toEqual({ limit: 5 })
  })

  it("creates and reorders Boards by explicit order", () => {
    const result = createBoardMutation(createData(), { name: " AI ", color: "purple", layer: "next" }, dependencies).data
    expect(Object.keys(result.boards)).toEqual(["reading", "new"])
    expect(getApplicationBoards(result).map(board => board.id)).toEqual(["reading", "new"])
    expect(result.boardOrder).toEqual(["reading", "new"])
    expect(result.boards.new).toMatchObject({ name: "AI" })
  })

  it("creates, moves, reorders and deletes LiveCards by ID", () => {
    const created = createLiveCardMutation(withTarget(), { boardId: "reading", feedId: "rss:new", source: { color: "slate", title: "RSS" }, patch: {} }, dependencies).data
    expect(getApplicationBoards(created)[0]?.nowLayer.liveCards.map(card => card.cardId)).toEqual(["new", "one"])
    const reordered = setNowLayerManualOrderMutation(created, { boardId: "reading", liveCards: ["one", "new"] }).data
    expect(getApplicationBoards(reordered)[0]?.nowLayer.liveCards.map(card => card.cardId)).toEqual(["one", "new"])
    const moved = moveLiveCardMutation(reordered, { boardId: "target", cardId: "one" }).data
    expect(moved.boards.target?.nowLayer.liveCards).toEqual(["one"])
    expect(deleteLiveCardMutation(moved, { cardId: "one" }).data.liveCards.one).toBeUndefined()
  })

  it("stores Widgets independently and keeps their scopes valid", () => {
    const installed = createLiveWidgetMutation(withTarget(), { boardId: "reading", insightId: "feed", dataScope: { type: "cards", cardIds: ["one"] }, size: {} }, { createId: () => "widget" }).data
    expect(installed.liveWidgets.widget).toMatchObject({ layout: { height: 2, width: 2 } })
    expect(installed.boards.reading?.nextLayer.liveWidgets).toEqual(["widget"])
    const configured = configureLiveWidgetMutation(installed, { liveWidgetId: "widget", patch: { metadata: { title: " Feed " } } }).data
    expect(configured.liveWidgets.widget?.patch?.metadata?.title).toBe("Feed")
    const moved = moveLiveWidgetMutation(configured, { boardId: "target", liveWidgetId: "widget" }).data
    expect(moved.liveWidgets.widget?.dataScope).toEqual({ type: "cards", cardIds: [] })
  })

  it("reorders and resizes Widgets", () => {
    const first = createLiveWidgetMutation(createData(), { boardId: "reading", insightId: "feed", dataScope: { type: "board" }, size: {} }, { createId: () => "first" }).data
    const second = createLiveWidgetMutation(first, { boardId: "reading", insightId: "feed", dataScope: { type: "board" }, size: {} }, { createId: () => "second" }).data
    const ordered = setNextLayerManualOrderMutation(second, { boardId: "reading", liveWidgetIds: ["first", "second"] }).data
    const resized = setLiveWidgetLayoutsMutation(ordered, { boardId: "reading", liveWidgets: [{ liveWidgetId: "second", width: 4, height: 3 }, { liveWidgetId: "first", width: 2, height: 2 }] }).data
    expect(getApplicationBoards(resized)[0]?.nextLayer.liveWidgets.map(widget => widget.liveWidgetId)).toEqual(["second", "first"])
    expect(resized.liveWidgets.second?.layout).toEqual({ width: 4, height: 3 })
  })

  it("transfers a deleted Board's entities before the target's entities", () => {
    const data = withTarget()
    data.liveCards.target = { ...data.liveCards.one! }
    data.boards.target!.nowLayer.liveCards = ["target"]
    const result = deleteBoardMutation(data, { boardId: "reading", targetBoardId: "target" }).data
    expect(result.boards.reading).toBeUndefined()
    expect(getApplicationBoards(result)[0]?.nowLayer.liveCards.map(card => card.cardId)).toEqual(["one", "target"])
  })
})
