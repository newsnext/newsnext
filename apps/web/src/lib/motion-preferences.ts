import { MotionGlobalConfig } from "motion"

let cleanup: (() => void) | undefined
/** The imperative Motion runtime shares one system preference across all roots. */
export function initializeMotionPreferences(): void {
  if (cleanup)
    return
  const preference = window.matchMedia("(prefers-reduced-motion: reduce)")
  const update = () => {
    MotionGlobalConfig.skipAnimations = preference.matches
  }
  update()
  preference.addEventListener("change", update)
  cleanup = () => {
    preference.removeEventListener("change", update)
    cleanup = undefined
  }
}
if (import.meta.hot)
  import.meta.hot.dispose(() => cleanup?.())
