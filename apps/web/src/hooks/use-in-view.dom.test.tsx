/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { flush } from "solid-js"
import { afterEach, expect, it, vi } from "bun:test"
import { useInView } from "./use-in-view"

let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  dispose = undefined
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

it.each([true, false])("retains mounted content for re-entry with initial visibility %s", (initiallyVisible) => {
  vi.useFakeTimers()
  let intersect!: (visible: boolean) => void
  const disconnect = vi.fn()
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
      intersect = visible => callback([{ isIntersecting: visible }])
    }

    observe() {}
    disconnect = disconnect
  })
  function Panel() {
    const ref = { current: null as Element | null }
    const visibility = useInView(ref, { retainForMs: 60000 })
    return <output ref={element => ref.current = element} data-visible={String(visibility.visible)} data-retained={String(visibility.retained)} data-initial={String(visibility.initiallyVisible)} />
  }
  const root = document.createElement("div")
  document.body.append(root)
  dispose = render(Panel, root)
  flush()
  const output = root.querySelector("output")!
  expect(output.dataset).toMatchObject({ visible: "false", retained: "false", initial: "undefined" })
  intersect(initiallyVisible)
  intersect(true)
  flush()
  expect(output.dataset).toMatchObject({ visible: "true", retained: "true", initial: String(initiallyVisible) })
  intersect(false)
  flush()
  expect(output.dataset).toMatchObject({ visible: "false", retained: "true" })
  vi.advanceTimersByTime(59999)
  flush()
  expect(output.dataset.retained).toBe("true")
  intersect(true)
  flush()
  vi.advanceTimersByTime(1)
  flush()
  expect(output.dataset).toMatchObject({ visible: "true", retained: "true" })
  intersect(false)
  vi.advanceTimersByTime(60000)
  flush()
  expect(output.dataset).toMatchObject({ visible: "false", retained: "false" })
  dispose()
  dispose = undefined
  expect(disconnect).toHaveBeenCalledOnce()
})
