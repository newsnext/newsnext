import { expect, it } from "bun:test"
import { getSortableData, getSortableTarget, isSortableData } from "./sortable-data"

it("separates the drag context from the instance even when both kinds have the same ID", () => {
  const drag = new AbortController()
  const widget = getSortableData({ kind: "widget", id: "weather", boardId: "source" }, "grid", drag.signal)
  const card = getSortableData({ kind: "card", boardId: "source", id: "weather" }, "row", new AbortController().signal)
  expect(isSortableData(widget, "card")).toBe(false)
  expect(isSortableData(widget, "widget")).toBe(true)
  expect(isSortableData(card, "card")).toBe(true)
  expect(isSortableData(card, "widget")).toBe(false)
  expect(getSortableTarget(card)).toMatchObject({ kind: "card", boardId: "source", id: "weather" })
  expect(getSortableTarget(widget)).toMatchObject({ kind: "widget", boardId: "source", id: "weather" })
  drag.abort()
  expect(isSortableData(widget, "widget")).toBe(false)
  expect(getSortableTarget(widget)).toBeUndefined()
  expect(isSortableData(card, "card")).toBe(true)
})

it("rejects unscoped, malformed and unrelated drags", () => {
  const widget = getSortableData({ kind: "widget", id: "weather", boardId: "source" }, "grid", new AbortController().signal)
  const card = getSortableData({ kind: "card", id: "weather", boardId: "source" }, "row", new AbortController().signal)
  for (const invalid of [undefined, "", 42, null]) {
    expect(getSortableTarget({ ...card, boardId: invalid })).toBeUndefined()
    expect(getSortableTarget({ ...widget, boardId: invalid })).toBeUndefined()
    expect(getSortableTarget({ ...widget, id: invalid })).toBeUndefined()
    expect(getSortableTarget({ ...widget, contextId: invalid })).toBeUndefined()
  }
  expect(getSortableTarget({ id: "weather", boardId: "source", contextId: "row", kind: "card" })).toBeUndefined()
})
