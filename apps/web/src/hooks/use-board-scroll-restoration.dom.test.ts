/** @jest-environment happy-dom */
import { createRoot, createSignal, flush } from "solid-js"
import { expect, it, vi } from "bun:test"
import { useBoardScrollRestoration } from "./use-board-scroll-restoration"

const probe = vi.hoisted(() => ({ enabled: (): boolean => true, root: document.createElement("div") }))
vi.mock("@/store/settings", () => ({
  persistedSettings: () => ({ appearance: { rememberBoardScrollPosition: probe.enabled() } }),
}))
vi.mock("@newsnext/ui/components/scroll-progress-context", () => ({
  useScrollProgressContext: () => ({ rootScrollContainer: probe.root }),
}))

it("changes scroll memory without moving the current view or reviving stale positions", async () => {
  const [enabled, setEnabled] = createSignal(true)
  const [board, setBoard] = createSignal("a")
  probe.enabled = enabled
  const root = probe.root
  const key = (id: string) => `newsnext:board-scroll:${JSON.stringify([id, "now"])}`
  sessionStorage.setItem(key("a"), "[15,90]")
  sessionStorage.setItem(key("b"), "[0,50]")
  const ready = vi.fn()
  const dispose = createRoot((dispose) => {
    useBoardScrollRestoration({
      get boardId() {
        return board()
      },
      get viewKey() {
        return board()
      },
      layer: "now",
      contentReady: true,
      onReady: ready,
    })
    return dispose
  })
  const settle = async () => {
    flush()
    await new Promise(resolve => window.requestAnimationFrame(resolve))
  }
  try {
    await settle()
    expect([root.scrollLeft, root.scrollTop]).toEqual([15, 90])
    setEnabled(false)
    await settle()
    expect(root.scrollTop).toBe(90)
    expect(ready).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new Event("pagehide"))
    setBoard("b")
    await settle()
    expect([root.scrollLeft, root.scrollTop]).toEqual([0, 0])
    expect(sessionStorage.getItem(key("a"))).toBeNull()
    expect(sessionStorage.getItem(key("b"))).toBeNull()
    root.scrollTop = 42
    root.dispatchEvent(new Event("scroll"))
    setEnabled(true)
    await settle()
    expect(root.scrollTop).toBe(42)
    root.scrollTop = 73
    root.dispatchEvent(new Event("scroll"))
    window.dispatchEvent(new Event("pagehide"))
    expect(sessionStorage.getItem(key("b"))).toBe("[0,73]")
    setBoard("a")
    await settle()
    expect(root.scrollTop).toBe(0)
    setBoard("b")
    await settle()
    expect(root.scrollTop).toBe(73)
  } finally {
    dispose()
    sessionStorage.clear()
  }
})

it.each(["now", "next"] as const)("restores the active %s row horizontally and the page vertically", async (layer) => {
  probe.enabled = () => true
  const root = probe.root
  const outgoing = document.createElement("div")
  outgoing.scrollLeft = 100
  const row = document.createElement("div")
  const active = document.createElement("div")
  active.dataset.activeLayer = ""
  outgoing.className = row.className = "board-scroll-row"
  active.append(row)
  root.append(outgoing, active)
  const key = `newsnext:board-scroll:${JSON.stringify(["mobile", layer])}`
  sessionStorage.setItem(key, "[360,20]")
  const dispose = createRoot((dispose) => {
    useBoardScrollRestoration({ boardId: "mobile", layer, viewKey: "mobile", contentReady: true })
    return dispose
  })
  try {
    flush()
    await new Promise(resolve => window.requestAnimationFrame(resolve))
    expect([root.scrollLeft, root.scrollTop, row.scrollLeft, outgoing.scrollLeft]).toEqual([0, 20, 360, 100])
    row.scrollLeft = 720
    row.dispatchEvent(new Event("scroll"))
    window.dispatchEvent(new Event("pagehide"))
    expect(sessionStorage.getItem(key)).toBe("[720,20]")
  } finally {
    dispose()
    root.replaceChildren()
    sessionStorage.clear()
  }
})
