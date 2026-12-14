/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { motionValue } from "motion"
import { createSignal, flush } from "solid-js"
import { expect, it, vi } from "bun:test"
import { TitleIslandProgress } from "./progress"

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
    const ring = root.querySelector("rect")!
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
    expect(root.querySelector("rect")).toBe(ring)
    expect(ring.getAttribute("stroke-dashoffset")).toBe("0.5")
    expect(ring.style.opacity).toBe("0.6")
    expect(ring.classList.contains("island-reconnecting")).toBe(false)
  } finally {
    root.querySelectorAll("div").forEach(node => node.getAnimations().forEach(animation => animation.finish()))
    dispose()
  }
})
