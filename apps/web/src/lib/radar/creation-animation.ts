import { animateElement, prefersReducedMotion } from "@newsnext/ui/lib/animate"

async function waitForCard(selector: string, signal: AbortSignal): Promise<HTMLElement | null> {
  const find = () => document.querySelector<HTMLElement>(selector)
  const existing = find()
  if (existing || signal.aborted) return existing
  const { promise, resolve } = Promise.withResolvers<HTMLElement | null>()
  const abort = () => resolve(null)
  const observer = new MutationObserver(() => {
    const element = find()
    if (element) resolve(element)
  })
  const timer = window.setTimeout(abort, 1500)
  observer.observe(document.body, { childList: true, subtree: true })
  signal.addEventListener("abort", abort, { once: true })
  try {
    return await promise
  } finally {
    clearTimeout(timer)
    observer.disconnect()
    signal.removeEventListener("abort", abort)
  }
}

export async function animateRadarCreation(cardId: string, preview: HTMLElement | null, prepare: () => Promise<void>, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return
  if (!preview || prefersReducedMotion()) {
    await prepare()
    return
  }
  const origin = preview.getBoundingClientRect()
  const clone = preview.cloneNode(true) as HTMLElement
  clone.inert = true
  clone.setAttribute("aria-hidden", "true")
  Object.assign(clone.style, {
    position: "fixed",
    left: `${origin.left}px`,
    top: `${origin.top}px`,
    width: `${origin.width}px`,
    height: `${origin.height}px`,
    margin: "0",
    pointerEvents: "none",
    transform: "none",
    transformOrigin: "top left",
    zIndex: "100",
  })
  document.body.append(clone)
  const removeClone = () => clone.remove()
  signal.addEventListener("abort", removeClone, { once: true })
  try {
    await prepare()
    const target = await waitForCard(`[data-live-card-id="${CSS.escape(cardId)}"]`, signal)
    if (!target || signal.aborted) return
    target.scrollIntoView({ block: "center", behavior: "instant" })
    const destination = target.getBoundingClientRect()
    if (!origin.width || !origin.height || !destination.width || !destination.height) return
    const visibility = target.style.visibility
    target.style.visibility = "hidden"
    try {
      const animation = animateElement(clone, [
        { transform: "translate(0px, 0px) scale(1, 1)" },
        { transform: `translate(${destination.left - origin.left}px, ${destination.top - origin.top}px) scale(${destination.width / origin.width}, ${destination.height / origin.height})` },
      ], { duration: 750, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" })
      const abort = () => animation.cancel()
      const { promise: deadline, resolve } = Promise.withResolvers<void>()
      const timer = window.setTimeout(resolve, 1000)
      signal.addEventListener("abort", abort, { once: true })
      try {
        await Promise.race([animation.finished, deadline])
      } finally {
        clearTimeout(timer)
        signal.removeEventListener("abort", abort)
        animation.cancel()
      }
    } finally {
      target.style.visibility = visibility
    }
  } finally {
    signal.removeEventListener("abort", removeClone)
    clone.remove()
  }
}
