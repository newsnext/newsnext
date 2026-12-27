/** @jest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "bun:test"
import { WordCloud } from "./word-cloud"

const engine = vi.hoisted(() => ({ getSprite: vi.fn(), place: vi.fn(), bounds: vi.fn() }))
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
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function mount(rows: WordCloud["rows"]) {
  const cloud = new WordCloud()
  cloud.rows = rows
  document.body.append(cloud)
  await cloud.updateComplete
  return { root: cloud.shadowRoot!, cloud }
}
function advanceFrame() {
  const [id, callback] = frames.entries().next().value!
  frames.delete(id)
  callback(0)
}
function finishLayout() {
  for (let frame = 0; frames.size && frame < 20; frame++)
    advanceFrame()
  expect(frames.size).toBe(0)
}

it("places larger words first, preserves datum colors and centers v2 bounds", async () => {
  const { root, cloud } = await mount([{ label: "small", value: 1 }, { label: "large", value: 9 }, { label: "", value: 5 }, { label: "unplaced", value: 4 }])
  advanceFrame()
  expect(engine.getSprite).toHaveBeenCalledTimes(1)
  expect(root.querySelector("svg")).toBeNull()
  finishLayout()
  await cloud.updateComplete
  expect(engine.getSprite.mock.calls.map(([text]) => text)).toEqual(["large", "", "unplaced", "small"])
  expect(root.querySelector("caption")!.textContent).toBe("Word cloud")
  expect(root.querySelectorAll("tbody tr")).toHaveLength(4)
  const words = [...root.querySelectorAll("text")]
  expect(words.map(word => word.textContent)).toEqual(["large", "small"])
  expect(words.map(word => word.getAttribute("fill"))).toEqual(["var(--color-theme-700)", "var(--color-theme-500)"])
  expect(Number(words[0]!.getAttribute("font-size"))).toBeGreaterThan(Number(words[1]!.getAttribute("font-size")))
  expect(root.querySelector("g")!.getAttribute("transform")).toBe("translate(200 150) scale(1.35) translate(-30 -40)")
})

it("cancels stale layouts on data changes and unmount", async () => {
  const { root, cloud } = await mount([{ label: "old", value: 1 }, { label: "pending", value: 2 }])
  advanceFrame()
  const staleFrame = frames.values().next().value!
  cloud.rows = [{ label: "new", value: 3 }]
  await cloud.updateComplete
  expect(frames.size).toBe(1)
  engine.getSprite.mockClear()
  staleFrame(0)
  expect(engine.getSprite).not.toHaveBeenCalled()
  finishLayout()
  await cloud.updateComplete
  expect(root.querySelector("text")!.textContent).toBe("new")
  cloud.rows = [{ label: "unmounted", value: 4 }]
  await cloud.updateComplete
  const unmountedFrame = frames.values().next().value!
  cloud.remove()
  expect(frames.size).toBe(0)
  engine.getSprite.mockClear()
  unmountedFrame(0)
  expect(engine.getSprite).not.toHaveBeenCalled()
})

it("clears the previous cloud when data is empty or no word can be placed", async () => {
  const { root, cloud } = await mount([{ label: "visible", value: 1 }])
  finishLayout()
  await cloud.updateComplete
  expect(root.querySelector("svg")).not.toBeNull()
  cloud.rows = []
  await cloud.updateComplete
  expect(root.querySelector("svg")).toBeNull()
  expect(frames.size).toBe(0)
  cloud.rows = [{ label: "unplaced", value: 1 }]
  engine.bounds.mockReturnValue(null)
  await cloud.updateComplete
  finishLayout()
  await cloud.updateComplete
  expect(root.querySelector("svg")).toBeNull()
})

it("reuses completed placements across visits only for matching rows, size and font", async () => {
  const rows = [{ label: "cached", value: 7 }]
  const first = await mount(rows)
  finishLayout()
  await first.cloud.updateComplete
  const svg = first.root.querySelector("svg")!.outerHTML
  first.cloud.remove()
  engine.getSprite.mockClear()
  const second = await mount(structuredClone(rows))
  expect(second.root.querySelector("svg")?.outerHTML).toBe(svg)
  expect(frames.size).toBe(0)
  expect(engine.getSprite).not.toHaveBeenCalled()
  second.cloud.rows = [{ label: "cached", value: 8 }]
  await second.cloud.updateComplete
  finishLayout()
  await second.cloud.updateComplete
  expect(engine.getSprite).toHaveBeenCalledOnce()
  second.cloud.remove()
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(320)
  const third = await mount(rows)
  finishLayout()
  expect(engine.getSprite).toHaveBeenCalledTimes(2)
  third.cloud.remove()
  vi.spyOn(window, "getComputedStyle").mockReturnValue({ fontFamily: "serif" } as CSSStyleDeclaration)
  await mount(rows)
  finishLayout()
  expect(engine.getSprite).toHaveBeenCalledTimes(3)
})

it("renders standalone rows safely and recovers after validation errors", async () => {
  const cloud = document.createElement("nn-word-cloud") as WordCloud
  const label = "<b>Word</b>"
  cloud.rows = [{ label, value: -2 }]
  document.body.append(cloud)
  await cloud.updateComplete
  const root = cloud.shadowRoot!
  expect(root.querySelector("[role=alert]")?.textContent).toContain("non-negative")
  expect(frames.size).toBe(0)

  cloud.rows = [{ label, value: 1 }, { label: 42, value: 1 }]
  cloud.caption = "Topics"
  await cloud.updateComplete
  finishLayout()
  await cloud.updateComplete
  expect(root.querySelector("[role=alert]")).toBeNull()
  expect(root.querySelector("caption")!.textContent).toBe("Topics")
  expect(root.querySelector("b")).toBeNull()
  expect([...root.querySelectorAll("text")].map(word => word.textContent)).toEqual([label, "42"])
  cloud.rows = structuredClone(cloud.rows)
  await cloud.updateComplete
  expect(frames.size).toBe(0)
})

it("reflows when the container resizes and resumes with rows received while disconnected", async () => {
  let resize!: () => void
  const disconnect = vi.fn()
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) {
      resize = callback
    }

    observe() {}
    disconnect = disconnect
  })
  const cloud = document.createElement("nn-word-cloud") as WordCloud
  cloud.rows = [{ label: "Before", value: 2 }]
  document.body.append(cloud)
  await cloud.updateComplete
  finishLayout()
  await cloud.updateComplete
  const root = cloud.shadowRoot!
  expect(root.querySelector("svg")!.getAttribute("viewBox")).toBe("0 0 400 300")
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(260)
  resize()
  await cloud.updateComplete
  finishLayout()
  await cloud.updateComplete
  expect(root.querySelector("svg")!.getAttribute("viewBox")).toBe("0 0 260 300")
  cloud.remove()
  expect(disconnect).toHaveBeenCalledOnce()
  cloud.rows = [{ label: "After", value: 4 }]
  await cloud.updateComplete
  expect(frames.size).toBe(0)
  document.body.append(cloud)
  await cloud.updateComplete
  finishLayout()
  await cloud.updateComplete
  expect(root.querySelector("text")?.textContent).toBe("After")
})
