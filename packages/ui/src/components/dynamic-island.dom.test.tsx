/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { createSignal, flush } from "solid-js"
import { expect, it, vi } from "bun:test"

const animate = vi.fn(() => ({ stop: vi.fn(), cancel: vi.fn(), finished: Promise.resolve() }))
vi.mock("motion/mini", () => ({ animate }))
const { DynamicIsland } = await import("./dynamic-island")

function finishPanels(root: HTMLElement) {
  root.querySelectorAll(".dynamic-island-surface > div").forEach(node => node.getAnimations().forEach(animation => animation.finish()))
  flush()
}

it("clips drag targets inside a native squircle and restores surface clipping when closing", () => {
  const root = document.createElement("div")
  const [expanded, setExpanded] = createSignal(false)
  const [width, setWidth] = createSignal(848)
  vi.stubGlobal("CSS", { supports: () => true })
  const targets = { get width() {
    return width()
  }, height: 174, shapeOnly: true, content: "targets" }
  const dispose = render(() => (
    <DynamicIsland top={26} expanded={expanded() ? targets : null}>
      title
    </DynamicIsland>
  ), root)
  try {
    flush()
    const surface = root.querySelector<HTMLElement>(".dynamic-island-surface")!
    const shell = surface.parentElement!
    const panel = () => surface.firstElementChild as HTMLElement
    expect(surface.classList.contains("overflow-hidden")).toBe(true)
    setExpanded(true)
    flush()
    expect(surface.classList.contains("overflow-hidden")).toBe(false)
    expect(panel().style.overflow).toBe("hidden")
    expect(panel().style.borderRadius).toBe("var(--radius-island)")
    expect(shell.hasAttribute("data-scale-backdrop")).toBe(true)
    expect(shell.style.getPropertyValue("--island-width")).toBe("848px")
    expect(shell.style.getPropertyValue("--island-height")).toBe("174px")
    expect(shell.style.getPropertyValue("--island-radius")).toBe("calc(var(--radius-island) * var(--corner-scale))")
    const activePanel = panel()
    setWidth(360)
    flush()
    expect(panel()).toBe(activePanel)
    expect(shell.style.getPropertyValue("--island-width")).toBe("360px")
    setExpanded(false)
    flush()
    expect(shell.hasAttribute("data-scale-backdrop")).toBe(false)
    expect(surface.classList.contains("overflow-hidden")).toBe(true)
    expect(panel().style.borderRadius).toBe("")
  } finally {
    vi.unstubAllGlobals()
    dispose()
  }
})

it("replaces drag targets in both directions without fading a second panel", async () => {
  animate.mockClear()
  const root = document.createElement("div")
  const [expanded, setExpanded] = createSignal(false)
  const [drag, setDrag] = createSignal(false)
  const dispose = render(() => (
    <DynamicIsland top={0} expanded={expanded() ? { shapeOnly: drag(), width: 400, height: 180, content: "targets" } : null}>title</DynamicIsland>
  ), root)
  try {
    flush()
    const shell = root.querySelector(".dynamic-island-shell")!
    setDrag(true)
    for (const open of [true, false, true, false]) {
      setExpanded(open)
      flush()
      const surface = root.querySelector(".dynamic-island-surface")!
      expect(shell.hasAttribute("data-collapsing")).toBe(!open)
      expect(surface.children.length).toBe(1)
      expect(surface.textContent).toBe(open ? "targets" : "title")
      expect(surface.firstElementChild!.getAnimations()).toHaveLength(0)
    }
    expect(animate).toHaveBeenCalledTimes(4)
    await Promise.resolve()
    expect(shell.hasAttribute("data-collapsing")).toBe(false)
    setDrag(false)
    setExpanded(true)
    flush()
    expect(root.querySelector(".dynamic-island-surface > [aria-hidden=true]")?.textContent).toBe("title")
  } finally {
    finishPanels(root)
    dispose()
  }
})

it("activates the compact title and listens for outside dismissal only while a notification is open", () => {
  const root = document.createElement("div")
  document.body.append(root)
  const activate = vi.fn()
  const dismiss = vi.fn()
  const [open, setOpen] = createSignal(false)
  const dispose = render(() => (
    <DynamicIsland top={26} onActivate={activate} expanded={open() ? { width: 300, height: 80, content: "notice", onDismiss: dismiss } : null}>
      title
    </DynamicIsland>
  ), root)
  try {
    flush()
    const shell = root.querySelector<HTMLElement>("[role=button]")!
    shell.click()
    for (const key of ["Enter", " "])
      shell.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }))
    expect(activate).toHaveBeenCalledTimes(3)
    setOpen(true)
    flush()
    expect(shell.getAttribute("role")).toBeNull()
    shell.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
    expect(dismiss).not.toHaveBeenCalled()
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
    window.dispatchEvent(new Event("scroll"))
    expect(dismiss).toHaveBeenCalledTimes(2)
    finishPanels(root)
    setOpen(false)
    flush()
    expect(shell.querySelector("[aria-hidden=true]")?.textContent).toBe("notice")
    finishPanels(root)
    expect(shell.textContent).toBe("title")
    expect(shell.querySelector(".dynamic-island-surface > div")!.getAnimations().some(animation => animation.playState === "running")).toBe(false)
    window.dispatchEvent(new Event("scroll"))
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
    expect(dismiss).toHaveBeenCalledTimes(2)
  } finally {
    finishPanels(root)
    dispose()
    root.remove()
  }
})
