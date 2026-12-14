/** @jest-environment happy-dom */
import { animateElement, prefersReducedMotion } from "@newsnext/ui/lib/animate"
import { afterEach, expect, it, vi } from "bun:test"
import { animateRadarCreation } from "./creation-animation"

vi.mock("@newsnext/ui/lib/animate", () => ({ animateElement: vi.fn(), prefersReducedMotion: vi.fn(() => false) }))
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  document.body.replaceChildren()
})

it.each(["finish", "abort", "timeout", "unavailable"])("restores the saved card and removes its preview on %s", async (result) => {
  vi.useFakeTimers()
  const preview = document.createElement("div")
  const target = document.createElement("div")
  target.dataset.liveCardId = "saved"
  target.style.visibility = "visible"
  target.scrollIntoView = vi.fn()
  vi.spyOn(preview, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 400, 500))
  vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(40, 80, 400, 500))
  document.body.append(preview)
  const finished = Promise.withResolvers<void>()
  const animation = { finished: finished.promise, cancel: vi.fn(() => finished.reject(new DOMException("Aborted", "AbortError"))) }
  if (result === "unavailable") {
    vi.mocked(animateElement).mockImplementationOnce(() => {
      throw new Error("Unavailable")
    })
  } else {
    vi.mocked(animateElement).mockReturnValueOnce(animation as unknown as Animation)
  }
  const controller = new AbortController()
  const running = animateRadarCreation("saved", preview, async () => {
    document.body.append(target)
  }, controller.signal)
  const completed = running.catch(error => error)
  await Promise.resolve()
  await Promise.resolve()
  if (result !== "unavailable") {
    expect(target.style.visibility).toBe("hidden")
    if (result === "finish") finished.resolve()
    if (result === "abort") controller.abort()
    if (result === "timeout") await vi.advanceTimersByTimeAsync(1000)
  }
  await completed
  expect(target.style.visibility).toBe("visible")
  expect(document.body.children).toHaveLength(2)
})

it("skips the flight for reduced motion and skips stale creation callbacks", async () => {
  vi.mocked(prefersReducedMotion).mockReturnValueOnce(true)
  const prepare = vi.fn(async () => {})
  await animateRadarCreation("saved", document.createElement("div"), prepare, new AbortController().signal)
  expect(prepare).toHaveBeenCalledOnce()
  expect(animateElement).not.toHaveBeenCalled()
  const controller = new AbortController()
  controller.abort()
  await animateRadarCreation("saved", null, prepare, controller.signal)
  expect(prepare).toHaveBeenCalledOnce()
})

it.each(["abort", "timeout"])("removes a preview when its destination never mounts on %s", async (result) => {
  vi.useFakeTimers()
  const preview = document.createElement("div")
  document.body.append(preview)
  const controller = new AbortController()
  const running = animateRadarCreation("missing", preview, async () => {}, controller.signal)
  await Promise.resolve()
  expect(document.body.children).toHaveLength(2)
  if (result === "abort") controller.abort()
  else await vi.advanceTimersByTimeAsync(1500)
  await running
  expect(document.body.children).toHaveLength(1)
  expect(animateElement).not.toHaveBeenCalled()
})
