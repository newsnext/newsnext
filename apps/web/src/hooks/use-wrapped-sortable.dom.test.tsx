/** @jest-environment happy-dom */
import type { ElementEventBasePayload } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import { createRoot, createSignal, flush } from "solid-js"
import { expect, it, vi, onTestFinished } from "bun:test"
import { getSortableData } from "@/lib/board/sortable-data"
import { useWrappedSortable } from "./use-wrapped-sortable"

function dragCard() {
  const list = document.createElement("ol")
  list.getBoundingClientRect = () => new DOMRect(0, 0, 300, 100)
  const [editable, setEditable] = createSignal(true)
  const [cardIds, setCardIds] = createSignal(["a", "b", "c"])
  const onMoveCard = vi.fn(async () => {})
  for (const [index, cardId] of cardIds().entries()) {
    const element = document.createElement("li")
    element.dataset.boardItemId = cardId
    element.getBoundingClientRect = () => new DOMRect(index * 100, 0, 100, 100)
    list.append(element)
  }
  const location = {
    input: { clientX: 98, clientY: 50, pageX: 98, pageY: 50, altKey: false, shiftKey: false, metaKey: false, ctrlKey: false, button: 0, buttons: 1 },
    dropTargets: [{ element: list, data: {}, dropEffect: "move" as const, isActiveDueToStickiness: false }],
  }
  const event: ElementEventBasePayload = {
    source: { element: list.lastElementChild as HTMLElement, dragHandle: null, data: getSortableData({ kind: "card", boardId: "source", id: "c" }, "row", new AbortController().signal) },
    location: { current: location, initial: location, previous: location },
  }
  const { sortable, dispose } = createRoot(dispose => ({
    sortable: useWrappedSortable({ get cardIds() {
      return cardIds()
    }, get editable() {
      return editable()
    }, failure: () => "Failed to move card", onMoveCard }),
    dispose,
  }))
  sortable.listRef.current = list
  sortable.onDragStart(event)
  sortable.onDrag(event)
  flush()
  expect(sortable.orderedCardIds).toEqual(["a", "c", "b"])
  return { sortable, dispose, event, onMoveCard, setCardIds, setEditable }
}

it("sends one card and an anchor, then releases the preview to the latest Board order", async () => {
  const { sortable, dispose, event, onMoveCard, setCardIds } = dragCard()
  onTestFinished(dispose)
  sortable.onDrop(event)
  expect(onMoveCard).toHaveBeenCalledExactlyOnceWith("c", "b")
  setCardIds(["new", "a", "c", "b"])
  await Promise.resolve()
  flush()
  expect(sortable.orderedCardIds).toEqual(["new", "a", "c", "b"])
})

it("discards a stale drag if another window adds a card or removes the source or target", () => {
  for (const updated of [["new", "a", "b", "c"], ["a", "c"], ["a", "b"]]) {
    const { sortable, dispose, event, onMoveCard, setCardIds } = dragCard()
    onTestFinished(dispose)
    setCardIds(updated)
    flush()
    sortable.onDrag(event)
    sortable.onDrop(event)
    expect(onMoveCard).not.toHaveBeenCalled()
    expect(sortable.orderedCardIds).toEqual(updated)
  }
})

it("drops the preview when its Board starts leaving, even if the pointer is released inside the list", () => {
  const { sortable, dispose, event, onMoveCard, setEditable } = dragCard()
  onTestFinished(dispose)
  expect(sortable.draggingId).toBe("c")
  setEditable(false)
  flush()
  expect(sortable.draggingId).toBeUndefined()
  expect(sortable.orderedCardIds).toEqual(["a", "b", "c"])
  sortable.onDrop(event)
  expect(onMoveCard).not.toHaveBeenCalled()
})

it("rolls back a rejected card move and reports the failure", async () => {
  const { sortable, dispose, event, onMoveCard } = dragCard()
  onTestFinished(dispose)
  onMoveCard.mockRejectedValueOnce(new Error("Move failed"))
  sortable.onDrop(event)
  await Promise.resolve()
  flush()
  expect(sortable.error).toBe("Move failed")
  expect(sortable.orderedCardIds).toEqual(["a", "b", "c"])
})
