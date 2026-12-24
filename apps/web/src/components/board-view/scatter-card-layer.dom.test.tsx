/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { createSignal, flush } from "solid-js"
import { afterEach, expect, it, vi } from "bun:test"
import { createBoardTransitionTimeline, ScatterCardLayer } from "./scatter-card-layer"

vi.mock("@newsnext/ui/components/scroll-progress-context", () => ({
  useScrollProgressContext: () => ({ rootScrollContainerRef: { current: null } }),
}))

let dispose: () => void
afterEach(() => {
  dispose()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

function mount(initialCards = true) {
  let tick: FrameRequestCallback | undefined
  vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((callback) => {
    tick = callback
    return 1
  })
  vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation(() => {
    tick = undefined
  })
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 500))
  const [state, setState] = createSignal<"active" | "outgoing">("active")
  const startTime = Math.floor(performance.now())
  const clock = vi.spyOn(document.timeline, "currentTime", "get").mockReturnValue(startTime)
  const [timeline, setTimeline] = createSignal({ ...createBoardTransitionTimeline(initialCards), entranceDelay: initialCards ? 0 : 180 })
  const root = document.createElement("main")
  document.body.append(root)
  dispose = render(() => (
    <ScatterCardLayer state={state()} ready timeline={timeline()} onEnterComplete={vi.fn()} onExitComplete={vi.fn()}>
      <article data-board-transition />
      <article data-board-transition />
    </ScatterCardLayer>
  ), root)
  flush()
  const animations = () => Array.from(root.querySelectorAll("article"), card => card.getAnimations()[0]!)
  function advance(ms: number) {
    clock.mockReturnValue(startTime + ms)
    const callback = tick
    tick = undefined
    callback?.(startTime + ms)
  }
  return {
    animations,
    scrollLocked: () => root.firstElementChild!.hasAttribute("data-card-scroll-locked"),
    startTime,
    advance,
    frames(from: number, through: number, interval = 16) {
      for (let t = from; t <= through; t += interval)
        advance(t)
    },
    exit(at = 25) {
      clock.mockReturnValue(startTime + at)
      setTimeline(previous => createBoardTransitionTimeline(true, previous))
      setState("outgoing")
      flush()
    },
    arrive() {
      const incoming = document.createElement("main")
      document.body.append(incoming)
      const cleanup = dispose
      const unmount = render(() => (
        <ScatterCardLayer state="active" ready timeline={timeline()} onEnterComplete={vi.fn()} onExitComplete={vi.fn()}>
          <article data-board-transition />
        </ScatterCardLayer>
      ), incoming)
      dispose = () => {
        cleanup()
        unmount()
      }
      flush()
      return incoming.querySelector("article")!.getAnimations()[0]!
    },
  }
}

it("keeps the first entrance visible across a long raster stall and hands off both cards together", () => {
  const { frames, animations, startTime, advance, scrollLocked } = mount()
  const cards = animations()
  expect(cards.map(card => card.effect?.getTiming().delay)).toEqual([0, 15])
  advance(800)
  expect(scrollLocked()).toBe(true)
  expect(cards[0]!.playState).toBe("paused")
  expect(cards[0]!.currentTime).toBeGreaterThan(0)
  expect(cards[0]!.currentTime).toBeLessThan(50)
  expect(cards[1]!.currentTime).toBe(cards[0]!.currentTime)
  frames(816, 976)
  expect(cards.map(card => card.playState)).toEqual(["running", "running"])
  expect(cards[0]!.startTime).toBeGreaterThan(startTime + 750)
  expect(cards[1]!.startTime).toBe(cards[0]!.startTime)
})

it("keeps both layers on the same guarded clock when switching during a cold opening", () => {
  const { frames, advance, animations, exit, arrive, scrollLocked } = mount()
  advance(800)
  exit(805)
  const leaving = animations()[0]!
  const arriving = arrive()
  expect(arriving.effect?.getTiming().delay).toBe(180)
  advance(1400)
  expect(leaving.playState).toBe("paused")
  expect(arriving.currentTime).toBe(leaving.currentTime)
  expect(arriving.currentTime).toBeLessThan(50)
  frames(1416, 1760)
  expect(leaving.playState).toBe("running")
  expect(arriving.playState).toBe("running")
  expect(leaving.startTime).toBe(arriving.startTime)
  expect(scrollLocked()).toBe(true)
})

it("stops guarding switches after a cold opening hands off to the browser", () => {
  const { frames, advance, animations, exit } = mount()
  advance(800)
  frames(816, 976)
  exit(980)
  expect(animations()[0]!.playState).toBe("running")
})

it("restores native scrolling before the first handoff and locks it again on an interrupted exit", () => {
  const { frames, animations, advance, exit, scrollLocked } = mount()
  frames(16, 96)
  expect(scrollLocked()).toBe(false)
  expect(animations()[0]!.playState).toBe("paused")
  exit()
  advance(112)
  expect(scrollLocked()).toBe(true)
})

it("holds the opening through consecutive raster stalls after native scrolling resumes", () => {
  const { frames, advance, animations, scrollLocked } = mount()
  const cards = animations()
  frames(16, 80)
  expect(scrollLocked()).toBe(false)
  for (const t of [480, 496, 512, 640, 656, 816, 832])
    advance(t)
  expect(cards.map(card => card.currentTime)).toEqual([80, 80])
  frames(848, 1184)
  expect(cards.map(card => card.playState)).toEqual(["running", "running"])
  expect(cards[0]!.startTime).toBe(cards[1]!.startTime)
})

it("keeps moving after a single late frame on a normal reload", () => {
  const { frames, advance, animations } = mount()
  const card = animations()[0]!
  frames(16, 80)
  advance(144)
  expect(card.currentTime).toBeGreaterThan(80)
  frames(160, 224)
  expect(card.playState).toBe("running")
})

it("guards a second stall just before the opening hands off", () => {
  const { frames, advance, animations } = mount()
  const card = animations()[0]!
  frames(16, 80)
  advance(480)
  frames(496, 768)
  expect(card.currentTime).toBe(144)
  advance(818)
  expect(card.playState).toBe("paused")
  expect(card.currentTime).toBe(144)
  frames(834, 1074)
  expect(card.playState).toBe("running")
})

it("hands playback back to the browser even if every frame is slow", () => {
  const { frames, animations, scrollLocked } = mount()
  const card = animations()[0]!
  frames(100, 2200, 100)
  expect(scrollLocked()).toBe(false)
  expect(card.playState).toBe("running")
})

it("resumes from the sampled frame without skipping a step at handoff", () => {
  const { frames, animations, startTime, advance } = mount()
  const cards = animations()
  const play = cards[0]!.play.bind(cards[0]!)
  const positions: (CSSNumberish | null)[] = []
  vi.spyOn(cards[0]!, "play").mockImplementation(() => {
    positions.push(cards[0]!.currentTime)
    play()
  })
  frames(16, 144)
  expect(cards[0]!.currentTime).toBe(144)
  advance(160)
  expect(positions).toEqual([160])
  expect(cards.map(card => card.playState)).toEqual(["running", "running"])
  expect(cards.map(card => card.startTime)).toEqual([startTime, startTime])
})

it("leaves the feed scrollable immediately with reduced motion", () => {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)")
  Object.defineProperty(media, "matches", { value: true })
  vi.spyOn(window, "matchMedia").mockReturnValue(media)
  const { scrollLocked } = mount()
  expect(scrollLocked()).toBe(false)
  expect(document.querySelector("[data-card-transition-state=entered]")).not.toBeNull()
})

it("keeps the shared clock and the staggered navigation delay on later visits", async () => {
  const { animations, startTime, advance, scrollLocked } = mount(false)
  expect(animations().map(card => card.startTime)).toEqual([startTime, startTime])
  expect(animations().map(card => card.effect?.getTiming().delay)).toEqual([180, 195])
  advance(800)
  expect(animations()[0]!.startTime).toBe(startTime)
  expect(scrollLocked()).toBe(true)
  const cards = animations()
  cards.forEach(card => card.finish())
  await Promise.allSettled(cards.map(card => card.finished))
  expect(scrollLocked()).toBe(false)
})

it("cancels the pending first frame when a new board interrupts the entrance", () => {
  const { animations, advance, exit, startTime } = mount()
  const cards = animations()
  advance(16)
  exit()
  expect(globalThis.cancelAnimationFrame).toHaveBeenCalled()
  advance(800)
  expect(cards.map(card => card.playState)).toEqual(["idle", "idle"])
  expect(animations().map(card => card.startTime)).toEqual([startTime + 25, startTime + 25])
})
