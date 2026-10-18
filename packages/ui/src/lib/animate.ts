const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)"

export function prefersReducedMotion(): boolean {
  return window.matchMedia(REDUCED_MOTION_QUERY).matches
}

/** Direct WAAPI playback must honor preferences independently of MotionConfig. */
export function animateElement(element: Element, frames: Keyframe[], options: KeyframeAnimationOptions): Animation {
  const preference = window.matchMedia(REDUCED_MOTION_QUERY)
  const reducedTiming = { duration: 0, delay: 0, endDelay: 0, iterations: 1 }
  const animation = element.animate(frames, preference.matches ? { ...options, ...reducedTiming } : options)
  const reduce = (): void => {
    if (!preference.matches) return
    animation.effect?.updateTiming(reducedTiming)
    // Prepared Board animations remain paused until the incoming content is ready.
    if (animation.playState !== "paused" && animation.playState !== "idle") animation.finish()
  }
  const cleanup = (): void => {
    preference.removeEventListener("change", reduce)
    animation.removeEventListener("finish", cleanup)
    animation.removeEventListener("cancel", cleanup)
  }
  preference.addEventListener("change", reduce)
  animation.addEventListener("finish", cleanup)
  animation.addEventListener("cancel", cleanup)
  return animation
}
