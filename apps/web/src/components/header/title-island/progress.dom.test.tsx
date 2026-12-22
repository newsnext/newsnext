/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { motionValue } from "motion"
import { createSignal, flush } from "solid-js"
import { expect, it, vi } from "bun:test"
import { TitleIslandProgress, TitleIslandProgressGlow } from "./progress"

it("restores the latest scroll position on the same ring after reconnecting", () => {
  const root = document.createElement("div")
  const [disconnected, setDisconnected] = createSignal(false)
  const progress = motionValue(0.25)
  const opacity = motionValue(0.6)
  const dispose = render(() => (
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
    const ring = root.querySelector<SVGGElement>("g[stroke-dasharray]")!
    expect(ring.getAttribute("stroke-dashoffset")).toBe("0.75")
    setDisconnected(true)
    flush()
    expect(root.querySelector("[aria-hidden=false] [role=status]")?.textContent).toBe("Reconnecting")
    expect(ring.classList.contains("island-reconnecting")).toBe(true)
    progress.set(0.5)
    expect(ring.getAttribute("stroke-dashoffset")).toBe("0")
    root.querySelectorAll("div").forEach(node => node.getAnimations().forEach(animation => animation.finish()))
    setDisconnected(false)
    flush()
    expect(root.querySelector("g[stroke-dasharray]")).toBe(ring)
    expect(ring.getAttribute("stroke-dashoffset")).toBe("0.5")
    expect(ring.style.opacity).toBe("0.6")
    expect(ring.classList.contains("island-reconnecting")).toBe(false)
  } finally {
    root.querySelectorAll("div").forEach(node => node.getAnimations().forEach(animation => animation.finish()))
    dispose()
  }
})

it("keeps every glow stroke on the same progress and reconnecting animation", () => {
  const root = document.createElement("div")
  const [disconnected, setDisconnected] = createSignal(false)
  const progress = motionValue(0.25)
  const opacity = motionValue(0)
  const dispose = render(() => <TitleIslandProgressGlow opacity={opacity} scrollYProgress={progress} reconnecting={disconnected()} />, root)
  try {
    flush()
    const glow = root.querySelector("g")!
    expect(glow.style.opacity).toBe("0")
    expect(glow.querySelectorAll("rect[pathLength=\"1\"]").length).toBeGreaterThan(1)
    opacity.set(1)
    progress.set(0.75)
    expect(glow.style.opacity).toBe("1")
    expect(glow.getAttribute("stroke-dashoffset")).toBe("0.25")
    setDisconnected(true)
    flush()
    expect(glow.getAttribute("stroke-dasharray")).toBe("0.2 0.8")
    expect(glow.style.opacity).toBe("0.35")
    progress.set(0.5)
    setDisconnected(false)
    flush()
    expect(glow.getAttribute("stroke-dashoffset")).toBe("0.5")
  } finally {
    dispose()
  }
})
