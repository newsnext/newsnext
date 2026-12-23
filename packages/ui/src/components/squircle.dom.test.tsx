/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { flush } from "solid-js"
import { expect, it, vi } from "bun:test"
import { SquircleBox } from "./squircle"

it("matches the native radius limit on short and narrow boxes only for the path fallback", () => {
  const root = document.createElement("div")
  const observe = vi.fn()
  const unobserve = vi.fn()
  let resize: (inlineSize: number, blockSize: number) => void
  let ref: HTMLDivElement
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: (entries: unknown[]) => void) {
      resize = (inlineSize, blockSize) => callback([{ target: ref, borderBoxSize: [{ inlineSize, blockSize }] }])
    }

    observe = observe
    unobserve = unobserve
  })
  vi.stubGlobal("CSS", { supports: (property: string) => property === "clip-path" })
  const dispose = render(() => (
    <SquircleBox
      radius="panel"
      ref={(node) => {
        ref = node
      }}
    />
  ), root)
  try {
    flush()
    expect(ref!.classList.contains("curve-panel")).toBe(true)
    expect(ref!.classList.contains("clip-squircle")).toBe(true)
    expect(observe).toHaveBeenCalledWith(ref!, { box: "border-box" })
    resize!(200, 40)
    expect(ref!.style.getPropertyValue("--curve-limit")).toBe("20px")
    resize!(32, 80)
    expect(ref!.style.getPropertyValue("--curve-limit")).toBe("16px")
    vi.stubGlobal("CSS", { supports: () => true })
    const disposeNative = render(() => <SquircleBox radius="panel" />, document.createElement("div"))
    flush()
    disposeNative()
    vi.stubGlobal("CSS", { supports: () => false })
    const plain = document.createElement("div")
    const disposePlain = render(() => <SquircleBox radius="shell" />, plain)
    flush()
    expect(plain.firstElementChild!.classList.contains("curve-shell")).toBe(true)
    disposePlain()
    expect(observe).toHaveBeenCalledTimes(1)
  } finally {
    dispose()
    vi.unstubAllGlobals()
  }
  expect(unobserve).toHaveBeenCalledWith(ref!)
})
