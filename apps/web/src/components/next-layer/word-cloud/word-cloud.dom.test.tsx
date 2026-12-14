/** @jest-environment happy-dom */
import type { WordCloudRow } from "./word-cloud-data"
import { render } from "@solidjs/web"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "bun:test"
import WidgetWordCloud from "./word-cloud"

const engine = vi.hoisted(() => ({ getSprite: vi.fn(), place: vi.fn(), bounds: vi.fn() }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
// Canvas rasterization is unavailable in happy-dom; exercise the v2 placement contract.
vi.mock("d3-cloud", () => ({
  default: class {
    size() {
      return this
    }

    overflow() {
      return this
    }

    strategy() {
      return this
    }

    random() {
      return this
    }

    getSprite = engine.getSprite
    place = engine.place
    bounds = engine.bounds
  },
}))

const frames = new Map<number, FrameRequestCallback>()
let nextFrame = 0
let dispose: (() => void) | undefined
beforeEach(() => {
  vi.clearAllMocks()
  frames.clear()
  let time = 0
  vi.spyOn(performance, "now").mockImplementation(() => time += 9)
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400)
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300)
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback)
    return nextFrame
  })
  vi.stubGlobal("cancelAnimationFrame", (frame: number) => frames.delete(frame))
  engine.getSprite.mockImplementation((text, options) => text.trim() ? { text, ...options } : null)
  engine.place.mockImplementation(sprite => sprite.text === "unplaced" ? null : { ...sprite, x: 30, y: 40 })
  engine.bounds.mockReturnValue([{ x: 10, y: 20 }, { x: 50, y: 60 }])
})
afterEach(() => {
  dispose?.()
  dispose = undefined
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function mount(rows: WordCloudRow[]) {
  const [currentRows, setRows] = createSignal(rows)
  const root = document.createElement("div")
  document.body.append(root)
  dispose = render(() => <WidgetWordCloud rows={currentRows()} layout={{ width: 2, height: 2 }} />, root)
  flush()
  return { root, setRows }
}
function advanceFrame() {
  const [id, callback] = frames.entries().next().value!
  frames.delete(id)
  callback(0)
  flush()
}
function finishLayout() {
  for (let frame = 0; frames.size && frame < 20; frame++)
    advanceFrame()
  expect(frames.size).toBe(0)
}

it("places larger words first, preserves datum colors and centers v2 bounds", () => {
  const { root } = mount([{ label: "small", value: 1 }, { label: "large", value: 9 }, { label: "", value: 5 }, { label: "unplaced", value: 4 }])
  advanceFrame()
  expect(engine.getSprite).toHaveBeenCalledTimes(1)
  expect(root.querySelector("svg")).toBeNull()
  finishLayout()
  expect(engine.getSprite.mock.calls.map(([text]) => text)).toEqual(["large", "", "unplaced", "small"])
  const words = [...root.querySelectorAll("text")]
  expect(words.map(word => word.textContent)).toEqual(["large", "small"])
  expect(words.map(word => word.getAttribute("fill"))).toEqual(["var(--color-theme-700)", "var(--color-theme-500)"])
  expect(Number(words[0]!.getAttribute("font-size"))).toBeGreaterThan(Number(words[1]!.getAttribute("font-size")))
  expect(root.querySelector("g")!.getAttribute("transform")).toBe("translate(200 150) scale(1.35) translate(-30 -40)")
})

it("cancels stale layouts on data changes and unmount", () => {
  const { root, setRows } = mount([{ label: "old", value: 1 }, { label: "pending", value: 2 }])
  advanceFrame()
  const staleFrame = frames.values().next().value!
  setRows([{ label: "new", value: 3 }])
  flush()
  expect(frames.size).toBe(1)
  engine.getSprite.mockClear()
  staleFrame(0)
  expect(engine.getSprite).not.toHaveBeenCalled()
  finishLayout()
  expect(root.querySelector("text")!.textContent).toBe("new")
  setRows([{ label: "unmounted", value: 4 }])
  flush()
  const unmountedFrame = frames.values().next().value!
  dispose!()
  dispose = undefined
  expect(frames.size).toBe(0)
  engine.getSprite.mockClear()
  unmountedFrame(0)
  expect(engine.getSprite).not.toHaveBeenCalled()
})

it("clears the previous cloud when data is empty or no word can be placed", () => {
  const { root, setRows } = mount([{ label: "visible", value: 1 }])
  finishLayout()
  expect(root.querySelector("svg")).not.toBeNull()
  setRows([])
  flush()
  expect(root.querySelector("svg")).toBeNull()
  expect(frames.size).toBe(0)
  setRows([{ label: "unplaced", value: 1 }])
  engine.bounds.mockReturnValue(null)
  flush()
  finishLayout()
  expect(root.querySelector("svg")).toBeNull()
})

it("reuses completed placements across visits only for matching rows, size and font", () => {
  const rows = [{ label: "cached", value: 7 }]
  const first = mount(rows)
  finishLayout()
  const svg = first.root.querySelector("svg")!.outerHTML
  dispose!()
  engine.getSprite.mockClear()
  const second = mount(structuredClone(rows))
  expect(second.root.querySelector("svg")?.outerHTML).toBe(svg)
  expect(frames.size).toBe(0)
  expect(engine.getSprite).not.toHaveBeenCalled()
  second.setRows([{ label: "cached", value: 8 }])
  flush()
  finishLayout()
  expect(engine.getSprite).toHaveBeenCalledOnce()
  dispose!()
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(320)
  mount(rows)
  finishLayout()
  expect(engine.getSprite).toHaveBeenCalledTimes(2)
  dispose!()
  vi.spyOn(window, "getComputedStyle").mockReturnValue({ fontFamily: "serif" } as CSSStyleDeclaration)
  mount(rows)
  finishLayout()
  expect(engine.getSprite).toHaveBeenCalledTimes(3)
})
