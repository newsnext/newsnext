import { createEffect, createSignal } from "solid-js"

export interface UseInViewOptions {
  root?: {
    current: Element | null
  }
  margin?: string
  retainForMs?: number
}
export function useInView(ref: {
  current: Element | null
}, options: UseInViewOptions = {}) {
  const [visible, setVisible] = createSignal(false)
  const [retained, setRetained] = createSignal(false)
  const [initiallyVisible, setInitiallyVisible] = createSignal<boolean>()
  createEffect(() => [options.root, ref, options.margin, options.retainForMs ?? 0] as const, ([currentRoot, currentRef, currentMargin, retainForMs]) => {
    if (!currentRef.current)
      return
    let exitTimer: number | undefined
    const clearExitTimer = () => window.clearTimeout(exitTimer)
    let intersecting = false
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry)
        return
      const visible = entry.isIntersecting
      setInitiallyVisible(previous => previous ?? visible)
      if (visible === intersecting)
        return
      intersecting = visible
      clearExitTimer()
      setVisible(visible)
      if (visible)
        setRetained(true)
      else if (retainForMs > 0 && Number.isFinite(retainForMs))
        exitTimer = window.setTimeout(setRetained, retainForMs, false)
      else
        setRetained(false)
    }, {
      root: currentRoot?.current ?? undefined,
      rootMargin: currentMargin,
    })
    observer.observe(currentRef.current)
    return () => {
      clearExitTimer()
      observer.disconnect()
    }
  })
  return { get visible() {
    return visible()
  }, get retained() {
    return retained()
  }, get initiallyVisible() {
    return initiallyVisible()
  } }
}
