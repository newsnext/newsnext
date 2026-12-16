import { afterEach, describe, expect, it, vi } from "bun:test"
import { animateElement, prefersReducedMotion } from "./animate"

class MotionPreference extends EventTarget {
  matches: boolean

  constructor(matches: boolean) {
    super()
    this.matches = matches
  }

  change(matches: boolean): void {
    this.matches = matches
    this.dispatchEvent(new Event("change"))
  }
}

class Playback extends EventTarget {
  playState: AnimationPlayState = "running"
  effect = { updateTiming: vi.fn() }
  finish = vi.fn(() => {
    this.playState = "finished"
    this.dispatchEvent(new Event("finish"))
  })
}

function playback(reduced = false) {
  const preference = new MotionPreference(reduced)
  const animation = new Playback()
  const animate = vi.fn((_frames: Keyframe[], _options: KeyframeAnimationOptions) => animation as unknown as Animation)
  const matchMedia = vi.fn(() => preference)
  vi.stubGlobal("window", { matchMedia })
  const element = { animate } as unknown as Element
  return { animate, animation, element, matchMedia, preference }
}

afterEach(() => vi.unstubAllGlobals())

describe("animateElement", () => {
  it("removes delays and repeated motion when reduction is enabled before playback", () => {
    const { animate, element, matchMedia } = playback(true)
    const frames = [{ opacity: 0 }, { opacity: 1 }]

    expect(prefersReducedMotion()).toBe(true)
    animateElement(element, frames, {
      duration: 400,
      delay: 200,
      endDelay: 100,
      iterations: Number.POSITIVE_INFINITY,
      fill: "both",
      easing: "ease-out",
    })

    expect(matchMedia).toHaveBeenCalledWith("(prefers-reduced-motion: reduce)")
    expect(animate).toHaveBeenCalledWith(frames, {
      duration: 0,
      delay: 0,
      endDelay: 0,
      iterations: 1,
      fill: "both",
      easing: "ease-out",
    })
  })

  it("preserves the caller's timing while motion remains enabled", () => {
    const { animate, animation, element, preference } = playback()
    const options = { duration: 320, delay: 80, fill: "forwards" as const }

    const result = animateElement(element, [{ opacity: 0 }, { opacity: 1 }], options)
    preference.change(false)

    expect(result).toBe<Playback>(animation)
    expect(animate.mock.calls[0]?.[1]).toBe(options)
    expect(animation.effect.updateTiming).not.toHaveBeenCalled()
    expect(animation.finish).not.toHaveBeenCalled()
  })

  it("finishes an active animation when reduced motion is enabled during playback", () => {
    const { animation, element, preference } = playback()
    animateElement(element, [{ opacity: 0 }, { opacity: 1 }], { duration: 400 })

    preference.change(true)

    expect(animation.effect.updateTiming).toHaveBeenCalledWith({ duration: 0, delay: 0, endDelay: 0, iterations: 1 })
    expect(animation.finish).toHaveBeenCalledOnce()
    expect(animation.playState).toBe("finished")
    preference.change(false)
    preference.change(true)
    expect(animation.effect.updateTiming).toHaveBeenCalledOnce()
    expect(animation.finish).toHaveBeenCalledOnce()
  })

  it.each(["paused", "idle"] as const)("updates %s animation timing without starting or finishing it", (state) => {
    const { animation, element, preference } = playback()
    animation.playState = state
    animateElement(element, [{ opacity: 0 }, { opacity: 1 }], { duration: 400 })

    preference.change(true)

    expect(animation.effect.updateTiming).toHaveBeenCalledWith({ duration: 0, delay: 0, endDelay: 0, iterations: 1 })
    expect(animation.finish).not.toHaveBeenCalled()
    expect(animation.playState).toBe(state)
    // A prepared Board animation still responds after its owner starts playback.
    animation.playState = "running"
    preference.change(false)
    preference.change(true)
    expect(animation.finish).toHaveBeenCalledOnce()
  })

  it.each(["finish", "cancel"])("stops observing preferences after %s", (event) => {
    const { animation, element, preference } = playback()
    animateElement(element, [{ opacity: 0 }, { opacity: 1 }], { duration: 400 })

    animation.dispatchEvent(new Event(event))
    preference.change(true)

    expect(animation.effect.updateTiming).not.toHaveBeenCalled()
    expect(animation.finish).not.toHaveBeenCalled()
  })
})
