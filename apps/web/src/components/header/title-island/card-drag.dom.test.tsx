/** @jest-environment happy-dom */
import type { CardDropDestination } from "@/lib/board/card-drop-target"
import { render } from "@solidjs/web"
import { flush, resolve } from "solid-js"
import { expect, it, vi } from "bun:test"
import { getCardDropTargetData } from "@/lib/board/card-drop-target"
import { getSortableData } from "@/lib/board/sortable-data"

const moveLiveCard = vi.fn()
const deleteLiveCard = vi.fn()
const moveWidget = vi.fn()
const deleteWidget = vi.fn()
const boards = [
  { id: "from", color: "red", name: "Source", nowLayer: { liveCards: [{ cardId: "one", source: { color: "orange" } }] }, nextLayer: { liveWidgets: [{ liveWidgetId: "widget", widgetId: "prices", patch: { metadata: { color: "green" } }, layout: { width: 3, height: 1 } }] } },
  { id: "to", color: "blue", name: "Target", nowLayer: { liveCards: [{ cardId: "two", source: { color: "teal" } }] }, nextLayer: { liveWidgets: [{ liveWidgetId: "wide", widgetId: "prices", patch: { metadata: { color: "pink" } }, layout: { width: 4, height: 2 } }, { liveWidgetId: "small", widgetId: "prices", layout: { width: 2, height: 1 } }] } },
]
let monitor: {
  onDragStart: (event: { source: { data: ReturnType<typeof getSortableData> } }) => void
  onDrag: (event: ReturnType<typeof over>) => void
  onDrop: (event: ReturnType<typeof over>) => void
}
let enterTrash: (event: { source: { data: object } }) => void
vi.mock("@/components/next-layer/catalog/widget-appearance", () => ({ readWidgetAppearanceSnapshots: () => ({ prices: { color: "amber" } }) }))
vi.mock("@/store/board", () => ({ boards: () => boards }))
vi.mock("@/lib/actions", () => ({ actions: { liveCard: { move: moveLiveCard, delete: deleteLiveCard }, liveWidget: { move: moveWidget, delete: deleteWidget } } }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@atlaskit/pragmatic-drag-and-drop-auto-scroll/element", () => ({ autoScrollForElements: () => () => {} }))
vi.mock("@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter", () => ({
  monitorForElements: (handlers: typeof monitor) => {
    monitor = handlers
    return () => {}
  },
  dropTargetForElements: ({ onDragEnter }: { onDragEnter?: typeof enterTrash }) => {
    if (onDragEnter) enterTrash = onDragEnter
    return () => {}
  },
}))
const { CardDragTargets, useCardDragFeature } = await import("./card-drag")

function over(element: Element, target: CardDropDestination) {
  element.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
  return { location: { current: { input: { clientX: 50, clientY: 50 }, dropTargets: [{ element, data: getCardDropTargetData(target) }] } } }
}

it("keeps the trash icon as the only target when there is no other Board", () => {
  const root = document.createElement("div")
  const dispose = render(() => <CardDragTargets boards={[]} incoming="blue" onRowHeight={() => {}} />, root)
  try {
    flush()
    expect(root.querySelector("[data-board-folder]")).toBeNull()
    expect(root.querySelector("[data-card-trash] > svg")).not.toBeNull()
    expect(root.textContent).toBe("")
  } finally {
    dispose()
  }
})

it("shows other Boards, keeps trash outside the scroller and routes move and delete separately", async () => {
  const root = document.createElement("div")
  const notify = vi.fn()
  function Island() {
    const feature = useCardDragFeature(notify)
    return <>{feature()?.content}</>
  }
  const dispose = render(() => <Island />, root)
  try {
    flush()
    await resolve(() => undefined)
    const card = { source: { data: getSortableData({ id: "one", kind: "card", boardId: "from" }, "row", new AbortController().signal) } }
    monitor.onDragStart(card)
    flush()
    expect(root.querySelectorAll("[data-board-folder]")).toHaveLength(1)
    const folder = root.querySelector("[data-board-folder=\"to\"]")!
    expect(folder.querySelector("[data-folder-thumbnail]")?.classList.contains("teal")).toBe(true)
    expect(folder.querySelector("[data-folder-slot]")?.classList.contains("orange")).toBe(true)
    const trash = root.querySelector<HTMLElement>("[data-card-trash]")!
    expect(folder.parentElement!.parentElement!.contains(trash)).toBe(false)
    expect(trash.classList.contains("curve-shell")).toBe(true)
    expect(trash.style.width).toBe("96px")
    expect(trash.textContent).toBe("")
    expect(trash.getAttribute("aria-label")).toBe("dropToDelete")
    const shake = vi.fn(() => new EventTarget())
    Object.defineProperty(trash.querySelector("svg")!, "animate", { value: shake })
    enterTrash(card)
    enterTrash(card)
    expect(shake).toHaveBeenCalledTimes(1)
    enterTrash({ source: { data: { ...card.source.data } } })
    expect(shake).toHaveBeenCalledTimes(2)
    monitor.onDrag(over(trash, { kind: "trash" }))
    flush()
    expect(trash.hasAttribute("data-over")).toBe(true)
    expect(trash.getAttribute("aria-label")).toBe("releaseToDelete")
    expect(trash.textContent).toBe("")
    const move = over(folder, { kind: "board", boardId: "to" })
    monitor.onDrag(move)
    flush()
    expect(trash.hasAttribute("data-over")).toBe(false)
    expect(trash.getAttribute("aria-label")).toBe("dropToDelete")
    expect(folder.hasAttribute("data-over")).toBe(true)
    expect(folder.querySelector("[data-folder-count]")?.textContent).toBe("1")
    const preview = document.createElement("div")
    preview.setAttribute("data-card-drag-preview", "")
    preview.getBoundingClientRect = () => new DOMRect(20, 50, 96, 120)
    folder.querySelector<HTMLElement>("[data-folder-slot]")!.getBoundingClientRect = () => new DOMRect(10, 20, 32, 40)
    const landing = Promise.withResolvers<void>()
    const animation = Object.assign(new EventTarget(), { finished: landing.promise })
    const animate = vi.fn(() => animation)
    Object.defineProperty(preview, "animate", { value: animate })
    document.body.append(preview)
    monitor.onDrop(move)
    flush()
    expect(animate).toHaveBeenCalledTimes(1)
    expect(root.contains(folder)).toBe(true)
    expect(preview.hasAttribute("data-placing")).toBe(true)
    expect(folder.querySelector("[data-folder-slot][data-landing]")).not.toBeNull()
    expect(moveLiveCard).toHaveBeenCalledTimes(1)
    animation.dispatchEvent(new Event("finish"))
    landing.resolve()
    await landing.promise
    flush()
    expect(preview.isConnected).toBe(false)
    expect(folder.querySelector("[data-landing]")).toBeNull()
    expect(root.contains(folder)).toBe(false)
    expect(moveLiveCard).toHaveBeenCalledWith({ cardId: "one", boardId: "to" })
    await Promise.resolve()
    expect(notify).not.toHaveBeenCalled()
    expect(deleteLiveCard).not.toHaveBeenCalled()
    moveLiveCard.mockRejectedValueOnce(new Error("offline"))
    monitor.onDragStart(card)
    flush()
    monitor.onDrop(over(root.querySelector("[data-board-folder]")!, { kind: "board", boardId: "to" }))
    await Promise.resolve()
    expect(notify).toHaveBeenCalledWith({ title: "moveCardFailed", description: "offline", tone: "error" })
    monitor.onDragStart(card)
    flush()
    monitor.onDrop(over(root.querySelector("[data-card-trash]")!, { kind: "trash" }))
    flush()
    expect(deleteLiveCard).toHaveBeenCalledWith({ cardId: "one" })
    const widget = { source: { data: getSortableData({ id: "widget", kind: "widget", boardId: "from" }, "grid", new AbortController().signal) } }
    monitor.onDragStart(widget)
    flush()
    const widgetFolder = root.querySelector("[data-board-folder]")!
    const thumbnails = () => Array.from(widgetFolder.querySelectorAll<HTMLElement>("[data-folder-thumbnail]"))
    const sizes = () => thumbnails().map(item => [item.style.width, item.style.height])
    expect(sizes()).toEqual([["65.92px", "40px"], ["32px", "19.04px"]])
    const slot = widgetFolder.querySelector<HTMLElement>("[data-folder-slot]")!
    expect(slot.classList.contains("green")).toBe(true)
    expect(thumbnails().map(item => item.className)).toEqual(["pink", "amber"])
    const initialSlot = slot.style.cssText
    expect(slot.hasAttribute("data-short")).toBe(true)
    monitor.onDrag(over(widgetFolder, { kind: "board", boardId: "to" }))
    flush()
    expect(widgetFolder.querySelector("[data-folder-count]")?.textContent).toBe("2")
    expect(slot.style.cssText).toBe(initialSlot)
    expect([slot.style.width, slot.style.height]).toEqual(["48.96px", "19.04px"])
    expect(sizes()).toEqual([["65.92px", "40px"], ["32px", "19.04px"]])
    monitor.onDrop(over(widgetFolder, { kind: "board", boardId: "to" }))
    flush()
    expect(moveWidget).toHaveBeenCalledWith({ liveWidgetId: "widget", boardId: "to" })
    expect(deleteWidget).not.toHaveBeenCalled()
    expect(root.contains(widgetFolder)).toBe(false)
    monitor.onDragStart(widget)
    flush()
    monitor.onDrop(over(root.querySelector("[data-card-trash]")!, { kind: "trash" }))
    expect(deleteWidget).toHaveBeenCalledWith({ liveWidgetId: "widget" })
    expect(deleteLiveCard).toHaveBeenCalledTimes(1)
  } finally {
    dispose()
  }
})
