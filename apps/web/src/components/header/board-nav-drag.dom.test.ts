/** @jest-environment happy-dom */
import { afterEach, expect, it, vi } from "bun:test"
import { centeredBoardRow, createBoardNavDrag } from "./board-nav-drag"

afterEach(() => vi.restoreAllMocks())

function mockAnimationFrame() {
  let tick: FrameRequestCallback | undefined
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    tick = callback
    return 1
  })
  return () => tick?.(16)
}

function setup(left = 200, edges = [0, 96, 192, 288]) {
  const trigger = document.createElement("div")
  vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(new DOMRect(left, 20, 96, 40))
  const select = vi.fn()
  const preview = vi.fn()
  const drag = createBoardNavDrag({ edges: () => edges, current: () => 1, preview, select })
  trigger.onpointerdown = event => drag.down(event as PointerEvent & { currentTarget: HTMLElement })
  trigger.onpointermove = drag.move
  trigger.onpointerup = drag.up
  const send = (type: string, x: number, clientY = 40) => trigger.dispatchEvent(new PointerEvent(type, { pointerId: 1, isPrimary: true, button: 0, clientX: left + x, clientY }))
  send("pointerdown", 48)
  return { send, select, preview, drag }
}

it("keeps a slightly moving click available for editing", () => {
  const { send, preview, drag } = setup()
  send("pointermove", 50)
  expect(preview).not.toHaveBeenCalled()
  send("pointerup", 50)
  expect(drag.shouldEdit(new MouseEvent("click", { detail: 1 }))).toBe(true)
})

it("anchors the current cell, reverses direction and selects only on release", () => {
  const { send, select, preview, drag } = setup()
  send("pointermove", 55)
  expect(preview).toHaveBeenLastCalledWith({ before: 96, after: 96, offset: 0, index: 1 })
  send("pointermove", -20)
  expect(preview).toHaveBeenLastCalledWith(expect.objectContaining({ index: 0 }))
  expect(select).not.toHaveBeenCalled()
  send("pointerup", 130)
  expect(select).toHaveBeenCalledWith(2)
  expect(preview).toHaveBeenLastCalledWith(null)
  expect(drag.shouldEdit(new MouseEvent("click", { detail: 1 }))).toBe(false)
  expect(drag.shouldEdit(new MouseEvent("click"))).toBe(true)
})

it("scrolls toward clipped boards without displacing the initial anchor", () => {
  const advanceFrame = mockAnimationFrame()
  const { send, preview, select } = setup(32)
  send("pointermove", -15)
  expect(preview).toHaveBeenLastCalledWith({ before: 20, after: 96, offset: 0, index: 0, mask: expect.stringContaining("transparent") })
  advanceFrame()
  expect(preview).toHaveBeenLastCalledWith(expect.objectContaining({ offset: -4 }))
  send("pointerup", -15)
  expect(select).toHaveBeenCalledWith(0)
})

it("cancels on return or Escape", () => {
  const { send, select, preview } = setup()
  send("pointermove", 130)
  send("pointerup", 48)
  send("pointerdown", 48)
  send("pointermove", 130)
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))
  expect(preview).toHaveBeenLastCalledWith(null)
  send("pointerup", 130)
  expect(select).not.toHaveBeenCalled()
})

it("uses the measured label widths and tolerates a small vertical drift", () => {
  const { send, select, preview } = setup(200, [0, 64, 160, 296])
  send("pointermove", 220, 65)
  expect(preview).toHaveBeenLastCalledWith({ before: 64, after: 136, offset: 0, index: 2 })
  send("pointerup", 220, 65)
  expect(select).toHaveBeenCalledWith(2)
})

it("holds the last preview outside the strip and resumes on re-entry", () => {
  const { send, select, preview } = setup()
  send("pointermove", 130)
  send("pointermove", 240)
  expect(preview).toHaveBeenLastCalledWith(expect.objectContaining({ index: 2 }))
  send("pointermove", -20, 120)
  expect(preview).toHaveBeenLastCalledWith(expect.objectContaining({ index: 2 }))
  expect(select).not.toHaveBeenCalled()
  send("pointermove", -20)
  expect(preview).toHaveBeenLastCalledWith(expect.objectContaining({ index: 0 }))
  send("pointerup", -20)
  expect(select).toHaveBeenCalledWith(0)
})

it("commits the edge board even when a fast drag skips it", () => {
  const { send, select, preview } = setup()
  send("pointermove", 350)
  expect(preview).toHaveBeenLastCalledWith(expect.objectContaining({ index: 2 }))
  send("pointerup", 350)
  expect(select).toHaveBeenLastCalledWith(2)
  send("pointerdown", 48)
  send("pointermove", 60)
  send("pointerup", -180, 90)
  expect(select).toHaveBeenLastCalledWith(0)
})

it("keeps the horizontal axis and commits the held highlight on vertical exit", () => {
  const { send, select } = setup()
  send("pointermove", 130)
  send("pointerup", 48, 240)
  expect(select).toHaveBeenCalledWith(2)
})

it("skips redundant previews and cancels a held drag on blur", () => {
  const { send, select, preview } = setup()
  send("pointermove", 120)
  send("pointermove", 130)
  expect(preview).toHaveBeenCalledTimes(1)
  window.dispatchEvent(new Event("blur"))
  send("pointerup", 130)
  expect(preview).toHaveBeenLastCalledWith(null)
  expect(select).not.toHaveBeenCalled()
})

it("locks a downward drag to the column and wraps past the last Board", () => {
  const { send, preview, select } = setup()
  send("pointermove", 50, 48)
  expect(preview).toHaveBeenLastCalledWith(expect.objectContaining({
    vertical: { first: 1, rowHeight: 40, width: 96, left: 0 },
    index: 1,
  }))
  send("pointermove", 48, 80)
  send("pointermove", 300, 90)
  expect(preview).toHaveBeenLastCalledWith(expect.objectContaining({ index: 2 }))
  expect(select).not.toHaveBeenCalled()
  send("pointerup", 48, 220)
  expect(select).toHaveBeenCalledWith(0)
})

it("keeps the previous Board reachable when dragging toward the window top", () => {
  const { send, preview, select } = setup()
  send("pointermove", 47, 10)
  expect(preview).toHaveBeenLastCalledWith(expect.objectContaining({ before: 12, index: 0 }))
  send("pointerup", 47, 0)
  expect(select).toHaveBeenCalledWith(0)
})

it("scrolls a clipped column without moving the trigger", () => {
  const advanceFrame = mockAnimationFrame()
  const count = Math.ceil(window.innerHeight / 40) + 2
  const { send, preview, select } = setup(200, Array.from({ length: count + 1 }, (_, index) => index * 96))
  send("pointermove", 48, window.innerHeight - 10)
  advanceFrame()
  expect(preview).toHaveBeenLastCalledWith(expect.objectContaining({
    before: 0,
    offset: 4,
    mask: expect.stringContaining("to bottom"),
  }))
  send("pointerup", 48, window.innerHeight - 10)
  expect(select).toHaveBeenCalledTimes(1)
})

it("wraps both ends around the selected Board without changing saved order", () => {
  const boards = ["a", "b", "c", "d", "e"].map(id => ({ id }))
  const ids = (current: string) => centeredBoardRow(boards, current, new Map()).map(board => board.id)
  expect(ids("a")).toEqual(["d", "e", "a", "b", "c"])
  expect(ids("e")).toEqual(["c", "d", "e", "a", "b"])
  expect(boards.map(board => board.id)).toEqual(["a", "b", "c", "d", "e"])
})

it("puts the extra Board on the narrower side of an even row", () => {
  const boards = ["a", "b", "c", "d"].map(id => ({ id }))
  const widths = new Map(boards.map(board => [board.id, 64]))
  widths.set("b", 120)
  expect(centeredBoardRow(boards, "a", widths).map(board => board.id)).toEqual(["c", "d", "a", "b"])
  widths.set("d", 150)
  expect(centeredBoardRow(boards, "a", widths).map(board => board.id)).toEqual(["d", "a", "b", "c"])
})
