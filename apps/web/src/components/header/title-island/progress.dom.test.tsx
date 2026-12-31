/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { motionValue } from "motion"
import { createSignal, flush } from "solid-js"
import { afterEach, expect, it, vi } from "bun:test"
import { TitleIslandProgress, TitleIslandProgressGlow } from "./progress"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it.each([false, true])("keeps the same progress path through scroll, resize and reconnect (glow %s)", (glow) => {
  const root = document.createElement("div")
  const strokes: number[] = []
  const paths: { d: string }[] = []
  vi.stubGlobal("Path2D", class {
    readonly d: string
    constructor(d: string) {
      this.d = d
      paths.push(this)
    }
  })
  let length = 0
  const context = {
    lineDashOffset: 0,
    globalAlpha: 0,
    translate: vi.fn(),
    clearRect: vi.fn(),
    scale: vi.fn(),
    setLineDash: ([size]: number[]) => length = size!,
    stroke: (path: unknown) => {
      expect(path).toBe(paths.at(-1))
      strokes.push(context.lineDashOffset / length)
    },
  }
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as CanvasRenderingContext2D)
  let resize!: (width: number) => void
  const disconnect = vi.fn()
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: (entries: { contentRect: DOMRect }[]) => void) {
      resize = (width) => {
        callback([{ contentRect: new DOMRect(0, 0, width, 40) }])
        flush()
      }
    }

    observe() {}
    disconnect = disconnect
  })
  const [disconnected, setDisconnected] = createSignal(false)
  const progress = motionValue(0.25)
  const opacity = motionValue(0)
  const dispose = render(() => glow
    ? <TitleIslandProgressGlow themeColor="blue" opacity={opacity} scrollYProgress={progress} reconnecting={disconnected()} />
    : (
        <TitleIslandProgress
          themeColor="blue"
          isAtTop={false}
          isNextLayer={false}
          handleScrollToTop={vi.fn()}
          opacity={opacity}
          scrollYProgress={progress}
          reconnecting={disconnected()}
          reconnectingLabel="Reconnecting"
        />
      ), root)
  try {
    flush()
    const ring = root.querySelector("canvas")!
    resize(150)
    expect(strokes).toHaveLength(0)
    opacity.set(0.6)
    expect(strokes).toEqual(Array.from({ length: glow ? 5 : 1 }, () => 0.75))
    progress.set(0.5)
    expect(strokes.at(-1)).toBe(0.5)
    expect(paths).toHaveLength(1)
    expect(paths[0]?.d).toStartWith("M20 0.5 H130 A19.5 19.5")
    expect(length).toBeCloseTo(220 + 39 * Math.PI)
    const previousLength = length
    resize(200)
    expect(paths).toHaveLength(2)
    expect(length).toBeGreaterThan(previousLength)
    expect(strokes.at(-1)).toBe(0.5)

    setDisconnected(true)
    flush()
    expect(ring.hidden).toBe(true)
    expect(root.querySelector(".island-reconnecting")?.getAttribute("stroke-dasharray")).toBe("0.2 0.8")
    const reconnectPaths = () => Array.from(root.querySelectorAll(".island-reconnecting path"), node => node.getAttribute("d"))
    expect(reconnectPaths()).toEqual(Array.from({ length: glow ? 5 : 1 }, () => paths[1]!.d))
    if (!glow) expect(root.querySelector("[aria-hidden=false] [role=status]")?.textContent).toBe("Reconnecting")
    strokes.length = 0
    resize(150)
    expect(reconnectPaths()).toEqual(Array.from({ length: glow ? 5 : 1 }, () => paths[0]!.d))
    progress.set(0.75)
    expect(strokes).toHaveLength(0)
    root.querySelectorAll("div").forEach(node => node.getAnimations().forEach(animation => animation.finish()))
    setDisconnected(false)
    flush()
    expect(paths).toHaveLength(3)
    expect(root.querySelector("canvas")).toBe(ring)
    expect(ring.hidden).toBe(false)
    expect(root.querySelector(".island-reconnecting")).toBeNull()
    expect(strokes).toEqual(Array.from({ length: glow ? 5 : 1 }, () => 0.25))
  } finally {
    root.querySelectorAll("div").forEach(node => node.getAnimations().forEach(animation => animation.finish()))
    dispose()
  }
  expect(disconnect).toHaveBeenCalledOnce()
})
