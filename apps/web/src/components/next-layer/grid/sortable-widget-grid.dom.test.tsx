/** @jest-environment happy-dom */
import type { ElementEventBasePayload } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import type { SortableWidgetNode } from "./widget-layout"
import type { DndContext } from "@/hooks/use-dnd-context"
import { ScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"
import { render } from "@solidjs/web"
import { createSignal, flush } from "solid-js"
import { expect, it, vi, onTestFinished } from "bun:test"
import { LayerViewport } from "@/components/board-view/layer-layout"
import { getSortableData } from "@/lib/board/sortable-data"
import { SortableWidgetGrid } from "./sortable-widget-grid"

type DragProps = Parameters<typeof DndContext>[0]
let monitors: DragProps
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/hooks/use-dnd-context", () => ({ DndContext: (props: DragProps) => {
  monitors = props
  return props.children
} }))

function mountGrid(initial: SortableWidgetNode[]) {
  const root = document.createElement("div")
  document.body.append(root)
  const [nodes, setNodes] = createSignal(initial)
  const [editable, setEditable] = createSignal(true)
  const onMove = vi.fn(async () => {})
  const onResize = vi.fn(async () => {})
  const dispose = render(() => (
    <ScrollProgressContext value={{ rootScrollContainer: null, rootScrollContainerRef: { current: null } }}>
      <LayerViewport pending={false} editable={editable()} onLayoutReady={vi.fn()}>
        {viewport => <SortableWidgetGrid viewport={viewport} label="Widgets" nodes={nodes()} onMove={onMove} onResize={onResize} renderItem={item => <span>{item().id}</span>} />}
      </LayerViewport>
    </ScrollProgressContext>
  ), root)
  onTestFinished(() => {
    dispose()
    root.remove()
  })
  flush()
  const grid = root.querySelector<HTMLElement>(".widget-grid")!
  return { root, grid, setNodes, setEditable, onMove, onResize }
}

function dragEvent(grid: HTMLElement, id: string) {
  const gesture = new AbortController()
  grid.getBoundingClientRect = () => new DOMRect(0, 0, 800, 1000)
  const location = {
    input: { clientX: 5, clientY: 5, pageX: 5, pageY: 5, altKey: false, shiftKey: false, metaKey: false, ctrlKey: false, button: 0, buttons: 1 },
    dropTargets: [{ element: grid, data: {}, dropEffect: "move" as const, isActiveDueToStickiness: false }],
  }
  const event: ElementEventBasePayload = {
    source: { element: grid, dragHandle: null, data: getSortableData({ id, boardId: "board", kind: "widget" }, "grid", gesture.signal) },
    location: { current: location, initial: location, previous: location },
  }
  const move = (x: number, y: number) => {
    const current = { ...location, input: { ...location.input, clientX: x, clientY: y } }
    const moved = { ...event, location: { ...event.location, current } }
    monitors.onDrag!(moved)
    flush()
    return moved
  }
  return { event, gesture, move }
}

it.each([
  ["middle", 267, "third"],
  ["end", 529, null],
  ["outside", -20, undefined],
  ["aborted", 267, undefined],
  ["original", 5, undefined],
] as const)("commits only the final Widget anchor on a drop at %s", (where, y, anchor) => {
  const nodes = ["first", "second", "third"].map(id => ({ id, w: 2, h: 1, minW: 2, minH: 1 }))
  const { grid, onMove } = mountGrid(nodes)
  const { event, gesture, move } = dragEvent(grid, "first")
  const slot = grid.querySelector<HTMLElement>(".widget-slot")!
  monitors.onDragStart!(event)
  move(5, 267)
  expect(slot.style.top).toBe("262px")
  move(5, -20)
  expect(slot.style.top).toBe("0px")
  const drop = move(5, y)
  if (where === "aborted") gesture.abort()
  monitors.onDrop!(drop)
  flush()
  if (anchor !== undefined)
    expect(onMove).toHaveBeenCalledExactlyOnceWith("first", anchor)
  else {
    expect(onMove).not.toHaveBeenCalled()
    expect(slot.style.top).toBe("0px")
  }
})

it("abandons the old four-column drag geometry when the widest Widget is removed or narrowed", () => {
  const narrow = { id: "narrow", w: 2, h: 2, minW: 2, minH: 1 }
  const wide = { ...narrow, id: "wide", w: 4 }
  const { root, grid, setNodes, onMove } = mountGrid([narrow, wide])
  const { event } = dragEvent(grid, narrow.id)
  for (const updated of [[narrow], [narrow, { ...wide, w: 2 }]]) {
    setNodes([narrow, wide])
    flush()
    monitors.onDragStart!(event)
    flush()
    expect(grid.getAttribute("data-interacting")).toBe("true")
    setNodes(updated)
    flush()
    monitors.onDrag!(event)
    monitors.onDrop!(event)
    flush()
    expect(onMove).not.toHaveBeenCalled()
    expect(root.querySelectorAll("[role=\"listitem\"]")).toHaveLength(updated.length)
    expect(grid.getAttribute("data-interacting")).not.toBe("true")
  }
})

function startNarrow() {
  const media = window.matchMedia("(width < 40rem)")
  let narrow = true
  Object.defineProperty(media, "matches", { get: () => narrow })
  const matchMedia = vi.spyOn(window, "matchMedia").mockReturnValue(media)
  onTestFinished(() => matchMedia.mockRestore())
  return (matches: boolean) => {
    narrow = matches
    media.dispatchEvent(new Event("change"))
    flush()
  }
}

it.each(["move", "width"])("preserves the full span across a narrow-screen %s preview", (action) => {
  const setNarrow = startNarrow()
  const tall = { id: "tall", w: 2, h: 4, minW: 2, minH: 1 }
  const { grid, onMove, onResize } = mountGrid([tall, { ...tall, id: "short", h: 1 }])
  const slot = grid.querySelector<HTMLElement>(".widget-slot")!
  expect(slot.style.height).toBe("500px")
  if (action === "move") {
    const { event, move } = dragEvent(grid, tall.id)
    monitors.onDragStart!(event)
    const drop = move(429, 5)
    expect(slot.style.left).toBe("424px")
    monitors.onDrop!(drop)
    expect(onMove).toHaveBeenCalledExactlyOnceWith("tall", null)
  } else {
    const handle = slot.querySelector<HTMLButtonElement>(".widget-resize-width")!
    handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }))
    expect(onResize).toHaveBeenCalledExactlyOnceWith({ liveWidgetId: "tall", width: 3, height: undefined })
  }
  setNarrow(false)
  expect(slot.style.height).toBe("1024px")
  expect(slot.style.top).toBe(action === "move" ? "262px" : "0px")
  expect(slot.style.width).toBe(action === "width" ? "612px" : "400px")
})

it("switches between horizontal columns and packed rows without replacing Widget content", () => {
  const setNarrow = startNarrow()
  const nodes = ["first", "second", "third"].map(id => ({ id, w: 2, h: 1, minW: 2, minH: 1 }))
  const { root } = mountGrid(nodes)
  const third = root.querySelectorAll<HTMLElement>(".widget-slot")[2]!
  const content = third.querySelector("span")!
  expect([third.style.left, third.style.top]).toEqual(["424px", "0px"])
  setNarrow(false)
  expect([third.style.left, third.style.top]).toEqual(["0px", "524px"])
  setNarrow(true)
  expect([third.style.left, third.style.top]).toEqual(["424px", "0px"])
  expect(root.querySelectorAll(".widget-slot span")[2]).toBe(content)
})

function resizeWidget() {
  const item = { id: "one", w: 2, h: 1, minW: 2, minH: 1 }
  const { root, grid, setNodes, setEditable, onResize } = mountGrid([item])
  const slot = grid.querySelector<HTMLElement>(".widget-slot")!
  const handle = grid.querySelector<HTMLButtonElement>(".widget-resize-height")!
  const pointer = (type: string, clientY: number, pointerId = 1) => {
    handle.dispatchEvent(new PointerEvent(type, { pointerId, clientY, button: 0, bubbles: true, cancelable: true }))
    flush()
  }
  pointer("pointerdown", 0)
  pointer("pointermove", 200)
  expect(grid.dataset.resizing).toBe("true")
  expect(slot.style.height).toBe("438px")
  return { root, grid, slot, handle, item, setNodes, setEditable, onResize, pointer }
}

it("keeps resize capture with its pointer and dismisses the preview on Escape outside the handle", () => {
  const { slot, handle, grid, onResize, pointer, item, setNodes } = resizeWidget()
  setNodes([{ ...item }])
  flush()
  pointer("pointerdown", 0, 2)
  pointer("pointermove", 400, 2)
  pointer("pointerup", 400, 2)
  expect(slot.style.height).toBe("438px")
  expect(onResize).not.toHaveBeenCalled()
  expect(document.activeElement).not.toBe(handle)
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
  flush()
  expect(grid.dataset.resizing).toBeUndefined()
  expect(slot.style.height).toBe("238px")
  pointer("pointerup", 200)
  expect(onResize).not.toHaveBeenCalled()
})

it.each(["depart", "lostpointercapture", "pointercancel", "external"])("cancels an active resize on %s", (reason) => {
  const { slot, grid, onResize, pointer, item, setNodes, setEditable } = resizeWidget()
  if (reason === "depart") setEditable(false)
  else if (reason === "external") setNodes([{ ...item, h: 2 }])
  else pointer(reason, 200)
  flush()
  expect(grid.dataset.resizing).toBeUndefined()
  expect(slot.style.height).toBe(reason === "external" ? "500px" : "238px")
  pointer("pointerup", 200)
  expect(onResize).not.toHaveBeenCalled()
})

it("keeps a new optimistic layout when an older resize fails and restores the saved span on failure", async () => {
  const { root, slot, handle, onResize, pointer } = resizeWidget()
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  onResize.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  pointer("pointerup", 200)
  expect(onResize).toHaveBeenCalledExactlyOnceWith({ liveWidgetId: "one", height: 2, width: undefined })
  expect(slot.style.height).toBe("500px")
  handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))
  flush()
  expect(onResize).toHaveBeenLastCalledWith({ liveWidgetId: "one", height: 3, width: undefined })
  first.reject(new Error("Old failure"))
  await Promise.resolve()
  flush()
  expect(slot.style.height).toBe("762px")
  expect(root.querySelector("[role=alert]")).toBeNull()
  second.reject(new Error("Resize failed"))
  await vi.waitFor(() => expect(root.querySelector("[role=alert]")?.textContent).toBe("Resize failed"))
  expect(slot.style.height).toBe("238px")
})
