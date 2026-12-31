/** @jest-environment happy-dom */
import { ScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"
import { render } from "@solidjs/web"
import { flush } from "solid-js"
import { afterEach, expect, it, vi } from "bun:test"

const navigate = vi.fn(async () => {})
vi.mock("@tanstack/solid-router", () => ({
  getRouteApi: () => ({
    useParams: () => () => ({ boardId: "b" }),
    useSearch: () => () => ({}),
  }),
  useNavigate: () => navigate,
}))
vi.mock("@/hooks/use-hotkeys", () => ({ useHotkeys: () => {} }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/components/board-dialog", () => ({
  BoardDialog: (props: { onDeleted: (destinationId: string) => void }) => (
    <button type="button" data-transfer onClick={() => props.onDeleted("c")} />
  ),
}))
vi.mock("@/store/board", () => ({
  applicationData: () => ({ boards: { b: { layer: "now" } } }),
  boards: () => ["a", "b", "c"].map((id, index) => ({ id, name: id, color: ["pink", "blue", "green"][index] })),
}))
const { BoardNav } = await import("./board-nav")
let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  document.body.replaceChildren()
  navigate.mockClear()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function touchOn(target: Element) {
  return (type: string, clientY?: number) => {
    const allowed = target.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
      touches: clientY === undefined ? [] : [{ clientX: 100, clientY }],
    }))
    flush()
    return allowed
  }
}

function setup(scrollHeight = 800) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(200, 20, 96, 40))
  const root = document.createElement("div")
  const style = document.createElement("style")
  style.textContent = "[data-board-tab] { margin-left: 4px; margin-right: 4px }"
  document.body.append(style)
  document.body.append(root)
  Object.defineProperties(root, { clientHeight: { value: 500 }, scrollHeight: { value: scrollHeight } })
  dispose = render(() => (
    <ScrollProgressContext value={{ rootScrollContainer: root, rootScrollContainerRef: { current: root } }}>
      <BoardNav onNotify={vi.fn()} />
    </ScrollProgressContext>
  ), root)
  flush()
  const nav = root.querySelector<HTMLElement>("[data-board-nav]")!
  vi.spyOn(nav, "getBoundingClientRect").mockReturnValue(new DOMRect(200, 20, 140, 40))
  const track = nav.querySelector<HTMLElement>(".board-nav-track")!
  const trigger = track.parentElement!.parentElement!
  const items = [...track.children]
  const send = (type: string, clientY: number) => {
    trigger.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, button: 0, clientX: 248, clientY }))
    flush()
  }
  const finish = () => {
    nav.dispatchEvent(Object.assign(new Event("animationend", { bubbles: true }), { animationName: "board-nav-settle" }))
    flush()
  }
  return { root, nav, track, items, send, finish }
}

it("replaces the deleted Board with its transfer destination in history", async () => {
  const { root } = setup()
  root.querySelector<HTMLButtonElement>("[data-board-tab=\"b\"]")!.click()
  await vi.waitFor(() => expect(root.querySelector("[data-transfer]")).not.toBeNull())
  root.querySelector<HTMLButtonElement>("[data-transfer]")!.click()
  await vi.waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ params: { boardId: "c" }, replace: true })))
})

it("moves the same labels and indicator into a column and back on release", () => {
  const { nav, track, items, send, finish } = setup()
  const indicator = track.querySelector(".board-nav-indicator")!
  expect(indicator.classList.contains("blue")).toBe(true)
  send("pointerdown", 40)
  send("pointermove", 80)
  expect(indicator.classList.contains("green")).toBe(true)
  expect(nav.hasAttribute("data-board-column")).toBe(true)
  expect(nav.hasAttribute("data-cover-create")).toBe(true)
  expect(nav.style.getPropertyValue("--strip-left")).toBe("0px")
  expect(nav.style.getPropertyValue("--strip-right")).toBe("-36px")
  expect(nav.querySelectorAll(".board-nav-track")).toHaveLength(1)
  expect(track.querySelector("[data-selected]")?.textContent).toBe("c")
  expect(navigate).not.toHaveBeenCalled()
  send("pointerup", 80)
  expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ params: { boardId: "c" } }))
  expect(nav.hasAttribute("data-cover-create")).toBe(false)
  expect(indicator.classList.contains("green")).toBe(true)
  expect(track.style.transform).toBe("translateY(-40px)")
  expect(nav.dataset.boardNav).toBe("collapsing")
  expect(track.querySelector("[aria-current=page]")?.textContent).toBe("c")
  track.dispatchEvent(Object.assign(new Event("animationend", { bubbles: true }), { animationName: "board-label-enter" }))
  flush()
  expect(nav.dataset.boardNav).toBe("collapsing")
  finish()
  expect(nav.dataset.boardNav).toBe("compact")
  expect(track.querySelector<HTMLElement>("[data-board-tab]")!.style.order).toBe("")
  expect(nav.querySelector(".board-nav-track")).toBe(track)
  for (const item of items)
    expect(item.parentElement).toBe(track)
})

it("keeps the previous label anchored on upward drag and ignores a stale finish during re-entry", () => {
  const { nav, track, send, finish } = setup()
  send("pointerdown", 40)
  send("pointermove", 10)
  expect(track.style.top).toBe("-40px")
  expect(track.querySelector("[data-selected]")?.textContent).toBe("a")
  expect(track.querySelector(".board-nav-indicator.pink")).not.toBeNull()
  send("pointercancel", 10)
  expect(track.querySelector(".board-nav-indicator.blue")).not.toBeNull()
  expect(track.style.transform).toBe("translateY(-40px)")
  send("pointerdown", 40)
  send("pointermove", 80)
  finish()
  expect(nav.dataset.boardNav).toBe("expanded")
  expect(track.querySelector("[data-selected]")?.textContent).toBe("c")
  send("pointermove", 40)
  send("pointerup", 40)
  finish()
  expect(nav.dataset.boardNav).toBe("compact")
  expect(track.querySelector("[aria-current=page]")?.textContent).toBe("b")
  expect(navigate).not.toHaveBeenCalled()
})

it("stops reading layout once a wheel gesture belongs to native scrolling", async () => {
  const { root } = setup()
  vi.useFakeTimers()
  const top = vi.fn(() => 100)
  Object.defineProperty(root, "scrollTop", { get: top })
  const wheel = (deltaY: number) => root.dispatchEvent(new WheelEvent("wheel", { deltaY, bubbles: true }))
  wheel(30)
  top.mockClear()
  top.mockReturnValue(300)
  for (let i = 0; i < 20; i++) {
    await vi.advanceTimersByTimeAsync(10)
    wheel(30)
  }
  await vi.advanceTimersByTimeAsync(200)
  expect(top).not.toHaveBeenCalled()
  expect(navigate).not.toHaveBeenCalled()
})

it("ignores momentum reaching the bottom and switches once after a fresh wheel burst", async () => {
  const { root } = setup()
  vi.useFakeTimers()
  const wheel = (deltaY: number) => root.dispatchEvent(new WheelEvent("wheel", { deltaY, bubbles: true }))
  wheel(100)
  root.scrollTop = 300
  wheel(100)
  wheel(100)
  await vi.advanceTimersByTimeAsync(200)
  expect(navigate).not.toHaveBeenCalled()
  wheel(100)
  wheel(100)
  wheel(-5)
  await vi.advanceTimersByTimeAsync(200)
  expect(navigate).not.toHaveBeenCalled()
  wheel(100)
  wheel(100)
  flush()
  const cue = root.querySelector("[data-board-pull]")!
  expect(cue.getAttribute("data-board-pull")).toBe("wheel")
  expect(cue.hasAttribute("data-ready")).toBe(true)
  expect(cue.querySelector(".green")?.textContent).toContain("c")
  expect(navigate).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(200)
  expect(navigate).toHaveBeenCalledTimes(1)
  expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ params: { boardId: "c" } }))
})

it("keeps a vertical pull from either gutter through minor sideways jitter", async () => {
  const { root } = setup()
  vi.useFakeTimers()
  const gutter = document.createElement("main")
  root.append(gutter)
  for (const direction of [-1, 1]) {
    root.scrollTop = direction < 0 ? 0 : 300
    const wheel = (deltaX: number, deltaY: number) => {
      gutter.dispatchEvent(new WheelEvent("wheel", { bubbles: true, clientX: direction < 0 ? 8 : window.innerWidth - 8, deltaX, deltaY: direction * deltaY }))
    }
    wheel(3, 1)
    wheel(0, 100)
    wheel(0, 100)
    wheel(2, 1)
    wheel(0, -1)
    await vi.advanceTimersByTimeAsync(200)
    expect(navigate).toHaveBeenLastCalledWith(expect.objectContaining({ params: { boardId: direction < 0 ? "a" : "c" } }))
  }
  expect(navigate).toHaveBeenCalledTimes(2)
})

it("requires the matching page edge before a touch starts, regardless of the finger position", () => {
  const { root } = setup()
  const touch = touchOn(root)
  for (const direction of [-1, 1]) {
    const edge = direction < 0 ? 0 : 300
    for (const initial of [150, 300 - edge]) {
      root.scrollTop = initial
      touch("touchstart", 250)
      root.scrollTop = edge
      expect(touch("touchmove", 250 - direction * 120)).toBe(true)
      touch("touchend")
      expect(navigate).not.toHaveBeenCalled()
    }
    touch("touchstart", 250)
    expect(touch("touchmove", 250 - direction * 120)).toBe(true)
    touch("touchend")
    expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ params: { boardId: direction < 0 ? "a" : "c" } }))
    navigate.mockClear()
  }
})

it("leaves native scrolling available when a pull reverses from the bottom gutter", () => {
  const { root } = setup()
  const gutter = root.appendChild(document.createElement("main"))
  const touch = touchOn(gutter)
  root.scrollTop = 300
  touch("touchstart", 300)
  expect(touch("touchmove", 278)).toBe(true)
  expect(root.querySelector("[data-board-pull]")?.getAttribute("data-board-pull")).toBe("touch")
  expect(touch("touchmove", 335)).toBe(true)
  expect(root.querySelector("[data-board-pull]")?.getAttribute("data-board-pull")).toBe("idle")
  touch("touchend")
  expect(navigate).not.toHaveBeenCalled()
})

it("ignores passing swipes in both directions on a single-screen Board", async () => {
  const { root } = setup(500)
  vi.useFakeTimers()
  const touch = touchOn(root)
  for (const direction of [-1, 1]) {
    touch("touchstart", 250)
    for (const distance of [90, 140, 190, 230]) {
      touch("touchmove", 250 + direction * distance)
      await vi.advanceTimersByTimeAsync(70)
    }
    touch("touchend")
    await vi.advanceTimersByTimeAsync(250)
    expect(navigate).not.toHaveBeenCalled()
    expect(root.querySelector("[data-board-pull]")?.hasAttribute("data-ready")).toBe(false)
  }
})

it("allows a held pull on a single-screen Board only after release", async () => {
  const { root } = setup(500)
  vi.useFakeTimers()
  const touch = touchOn(root)
  touch("touchstart", 250)
  touch("touchmove", 100)
  await vi.advanceTimersByTimeAsync(200)
  expect(navigate).not.toHaveBeenCalled()
  touch("touchend")
  expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ params: { boardId: "c" } }))
})

it("lets a touch pull retreat or cancel before committing on release", () => {
  const { root } = setup()
  root.scrollTop = 300
  const touch = touchOn(root)
  touch("touchstart", 200)
  touch("touchmove", 100)
  const cue = root.querySelector("[data-board-pull]")!
  expect(cue.hasAttribute("data-ready")).toBe(true)
  touch("touchmove", 122)
  expect(cue.hasAttribute("data-ready")).toBe(true)
  expect(cue.textContent).toBe("c")
  expect(cue.querySelector("circle:last-child")?.getAttribute("stroke-dashoffset")).toBe("0")
  touch("touchmove", 158)
  expect(cue.hasAttribute("data-ready")).toBe(false)
  expect(cue.querySelector("circle:last-child")?.getAttribute("stroke-dashoffset")).toBe("0.5")
  touch("touchmove", 180)
  touch("touchend")
  touch("touchstart", 200)
  touch("touchmove", 100)
  touch("touchcancel")
  expect(cue.getAttribute("data-board-pull")).toBe("idle")
  expect(cue.hasAttribute("data-ready")).toBe(false)
  expect(navigate).not.toHaveBeenCalled()
  touch("touchstart", 200)
  touch("touchmove", 100)
  expect(navigate).not.toHaveBeenCalled()
  touch("touchend")
  expect(navigate).toHaveBeenCalledTimes(1)
})

it("leaves nested scrolling and pinch zoom alone at the bottom", async () => {
  const { root } = setup()
  vi.useFakeTimers()
  root.scrollTop = 300
  const list = document.createElement("div")
  list.style.overflowY = "auto"
  Object.defineProperties(list, { clientHeight: { value: 100 }, scrollHeight: { value: 500 } })
  root.append(list)
  for (const target of [list, root]) {
    for (let i = 0; i < 4; i++) {
      // happy-dom omits modifier keys from WheelEventInit.
      const event = new WheelEvent("wheel", { bubbles: true, deltaY: 100 })
      Object.defineProperty(event, "ctrlKey", { value: target === root })
      target.dispatchEvent(event)
    }
    await vi.advanceTimersByTimeAsync(200)
  }
  expect(navigate).not.toHaveBeenCalled()
})

it("requires a fresh upward wheel burst at the top to open the previous Board", async () => {
  const { root } = setup()
  vi.useFakeTimers()
  const wheel = () => root.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, bubbles: true }))
  root.scrollTop = 90
  wheel()
  root.scrollTop = 0
  wheel()
  wheel()
  await vi.advanceTimersByTimeAsync(200)
  expect(navigate).not.toHaveBeenCalled()
  wheel()
  flush()
  const cue = root.querySelector("[data-board-pull]")!
  expect(cue.textContent).toBe("a")
  expect(cue.hasAttribute("data-ready")).toBe(false)
  expect(cue.querySelector(".pink")?.textContent).toContain("a")
  wheel()
  expect(navigate).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(200)
  expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ params: { boardId: "a" } }))
})

it("pulls down from the top to open the previous Board only on release", () => {
  const { root } = setup()
  const touch = touchOn(root)
  touch("touchstart", 120)
  touch("touchmove", 20)
  touch("touchend")
  expect(navigate).not.toHaveBeenCalled()
  touch("touchstart", 120)
  touch("touchmove", 220)
  expect(navigate).not.toHaveBeenCalled()
  touch("touchend")
  expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ params: { boardId: "a" } }))
})

it("leaves vertical touch drags on Board Nav to the board picker at either page edge", () => {
  const { root, track } = setup()
  const tab = track.querySelector("[data-board-tab]")!
  const touch = touchOn(tab)
  for (const top of [0, 300]) {
    root.scrollTop = top
    touch("touchstart", 120)
    expect(touch("touchmove", top === 0 ? 220 : 20)).toBe(true)
    expect(root.querySelector("[data-board-pull]")?.getAttribute("data-board-pull")).toBe("idle")
    touch("touchend")
    expect(navigate).not.toHaveBeenCalled()
  }
})

it("starts on the correct edge, coalesces wheel input and cancels pending paints", () => {
  const { root } = setup()
  const cue = root.querySelector<HTMLElement>("[data-board-pull]")!
  vi.spyOn(performance, "now").mockReturnValue(100)
  const frames: FrameRequestCallback[] = []
  vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation(callback => frames.push(callback))
  const cancel = vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation(() => {})
  const wheel = (deltaY: number) => root.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY }))
  wheel(-30)
  wheel(-60)
  flush()
  expect(frames).toHaveLength(1)
  expect(cue.style.transform).toContain("-32px")
  frames[0]!(116)
  flush()
  const opacity = Number(cue.style.opacity)
  expect(opacity).toBeGreaterThan(0)
  expect(opacity).toBeLessThan(1)
  expect(frames).toHaveLength(2)
  wheel(20)
  flush()
  expect(cancel).toHaveBeenCalledWith(2)
  expect(cue.dataset.boardPull).toBe("idle")
  expect(navigate).not.toHaveBeenCalled()
})
