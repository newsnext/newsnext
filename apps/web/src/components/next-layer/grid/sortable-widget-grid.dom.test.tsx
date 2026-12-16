/** @jest-environment happy-dom */
import type { ElementEventBasePayload } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import type { DndContext } from "@/hooks/use-dnd-context"
import { ScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"
import { render } from "@solidjs/web"
import { createSignal, flush } from "solid-js"
import { expect, it, vi, onTestFinished } from "bun:test"
import { getSortableData } from "@/lib/board/sortable-data"
import { SortableWidgetGrid } from "./sortable-widget-grid"

type DragProps = Parameters<typeof DndContext>[0]
let monitors: DragProps
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/hooks/use-dnd-context", () => ({ DndContext: (props: DragProps) => {
  monitors = props
  return props.children
} }))

it("abandons the old four-column drag geometry when the widest Widget is removed or narrowed", () => {
  const root = document.createElement("div")
  const narrow = { id: "narrow", w: 2, h: 2, minW: 2, minH: 1 }
  const wide = { ...narrow, id: "wide", w: 4 }
  const [nodes, setNodes] = createSignal([narrow, wide])
  const onMove = vi.fn(async () => {})
  const dispose = render(() => (
    <ScrollProgressContext value={{ rootScrollContainer: null, rootScrollContainerRef: { current: null } }}>
      <SortableWidgetGrid label="Widgets" nodes={nodes()} enabled onMove={onMove} onResize={vi.fn()} renderItem={item => <span>{item().id}</span>} />
    </ScrollProgressContext>
  ), root)
  onTestFinished(dispose)
  const grid = root.querySelector<HTMLElement>(".widget-grid")!
  grid.getBoundingClientRect = () => new DOMRect(0, 0, 800, 500)
  const location = {
    input: { clientX: 5, clientY: 5, pageX: 5, pageY: 5, altKey: false, shiftKey: false, metaKey: false, ctrlKey: false, button: 0, buttons: 1 },
    dropTargets: [{ element: grid, data: {}, dropEffect: "move" as const, isActiveDueToStickiness: false }],
  }
  const event: ElementEventBasePayload = {
    source: { element: grid, dragHandle: null, data: getSortableData({ id: "narrow", cardId: "grid", kind: "widget" }) },
    location: { current: location, initial: location, previous: location },
  }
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

it("switches between horizontal columns and packed rows without replacing Widget content", () => {
  const media = window.matchMedia("(width < 40rem)")
  let narrow = true
  Object.defineProperty(media, "matches", { get: () => narrow })
  const matchMedia = vi.spyOn(window, "matchMedia").mockReturnValue(media)
  onTestFinished(() => matchMedia.mockRestore())
  const root = document.createElement("div")
  const nodes = ["first", "second", "third"].map(id => ({ id, w: 2, h: 1, minW: 2, minH: 1 }))
  const dispose = render(() => (
    <ScrollProgressContext value={{ rootScrollContainer: null, rootScrollContainerRef: { current: null } }}>
      <SortableWidgetGrid label="Widgets" nodes={nodes} enabled onMove={vi.fn()} onResize={vi.fn()} renderItem={item => <span>{item().id}</span>} />
    </ScrollProgressContext>
  ), root)
  onTestFinished(dispose)
  flush()
  const third = root.querySelectorAll<HTMLElement>(".widget-slot")[2]!
  const content = third.querySelector("span")!
  expect([third.style.left, third.style.top]).toEqual(["424px", "0px"])
  narrow = false
  media.dispatchEvent(new Event("change"))
  flush()
  expect([third.style.left, third.style.top]).toEqual(["0px", "524px"])
  narrow = true
  media.dispatchEvent(new Event("change"))
  flush()
  expect([third.style.left, third.style.top]).toEqual(["424px", "0px"])
  expect(root.querySelectorAll(".widget-slot span")[2]).toBe(content)
})
