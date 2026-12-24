/** @jest-environment happy-dom */
import { expect, it, vi } from "bun:test"
import { getSortableData } from "@/lib/board/sortable-data"

const stop = vi.fn()
let monitor: {
  onDrag: (event: { location: { current: { input: MouseEvent } } }) => void
  onDrop: () => void
}
vi.mock("@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter", () => ({
  monitorForElements(handlers: typeof monitor) {
    monitor = handlers
    return stop
  },
}))
const { generateCardDragPreview } = await import("./drag-preview")

function capture(widget = false) {
  const card = document.createElement("article")
  card.className = "red"
  const faces = document.createElement("div")
  faces.className = "blue"
  card.append(faces)
  for (const name of ["front", "back"]) {
    const shell = document.createElement("div")
    shell.setAttribute("data-card-shell", "")
    const body = document.createElement("div")
    body.textContent = name
    const header = document.createElement("header")
    header.innerHTML = "<button data-card-icon><img alt=\"icon\"></button>"
    header.append(name)
    shell.append(header, body)
    faces.append(shell)
  }
  const active = faces.lastElementChild!
  if (widget) {
    card.setAttribute("data-short", "")
    active.append(document.createElement("iframe"))
  }
  active.getBoundingClientRect = () => new DOMRect(140, 90, widget ? 400 : 612, widget ? 238 : 500)
  const nativeSetDragImage = vi.fn<DataTransfer["setDragImage"]>()
  const current = { input: new MouseEvent("dragstart", { clientX: 545, clientY: 112 }), dropTargets: [] }
  const data = getSortableData({ kind: widget ? "widget" : "card", boardId: "board", id: "item" }, "grid", new AbortController().signal)
  generateCardDragPreview({
    source: { element: card, dragHandle: active.firstElementChild, data },
    location: { current, initial: current, previous: { dropTargets: [] } },
    nativeSetDragImage,
  })
  expect(nativeSetDragImage).toHaveBeenCalledTimes(1)
  return { active, preview: document.querySelector<HTMLElement>("[data-card-drag-preview]")! }
}

it("uses the grabbed face's icon and theme without the title and tracks the viewport after scrolling", () => {
  const { active, preview } = capture()
  try {
    expect(document.querySelectorAll("[data-card-drag-preview]")).toHaveLength(1)
    expect(preview.textContent).toBe("")
    expect(preview.querySelector("img")?.alt).toBe("icon")
    expect(preview.classList.contains("blue")).toBe(true)
    expect(preview.querySelector("button")).toBeNull()
    expect(preview.style.width).toBe("146.88px")
    expect(preview.style.height).toBe("120px")
    active.getBoundingClientRect = () => new DOMRect(140, -910, 612, 500)
    monitor.onDrag({ location: { current: { input: new MouseEvent("dragover", { clientX: 600, clientY: 400 }) } } })
    expect(preview.style.transform).toBe("translate3d(600px, 400px, 0) translate(-50%, -12px)")
  } finally {
    monitor.onDrop()
  }
  expect(stop).toHaveBeenCalledTimes(1)
  expect(preview.isConnected).toBe(false)
})

it("keeps the iframe in the original widget and uses a short thumbnail", () => {
  const { active, preview } = capture(true)
  try {
    expect(preview.hasAttribute("data-short")).toBe(true)
    expect(preview.style.width).toBe("96px")
    expect(preview.style.height).toBe("57.12px")
    expect(preview.querySelector("iframe")).toBeNull()
    expect(active.querySelector("iframe")).not.toBeNull()
  } finally {
    monitor.onDrop()
  }
  expect(preview.isConnected).toBe(false)
})
