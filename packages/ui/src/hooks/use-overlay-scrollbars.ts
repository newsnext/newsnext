import type { Ref } from "solid-js"
import { createEffect, createSignal } from "solid-js"

const nativeOverlaySupport = new WeakMap<Document, boolean>()
function hasNativeOverlayScrollbars(document: Document): boolean {
  const cached = nativeOverlaySupport.get(document)
  if (cached !== undefined)
    return cached
  const probe = document.createElement("div")
  probe.style.cssText = "all:initial;position:fixed;top:-9999px;width:100px;height:100px;overflow:scroll;scrollbar-width:auto;visibility:hidden;pointer-events:none;contain:strict"
  document.body.append(probe)
  const supported = probe.offsetWidth === probe.clientWidth && probe.offsetHeight === probe.clientHeight
  probe.remove()
  nativeOverlaySupport.set(document, supported)
  return supported
}
export function initializeOverlayScrollbars(element: HTMLElement | null): (() => void) | undefined {
  // Native overlay environments skip the library import entirely (cached per document).
  if (!element || hasNativeOverlayScrollbars(element.ownerDocument))
    return
  let cancelled = false
  let destroy: (() => void) | undefined
  const initialize = async (): Promise<void> => {
    try {
      const scrollbarModule = await import("../lib/overlay-scrollbars")
      if (!cancelled)
        destroy = scrollbarModule.initOverlayScrollbars(element)
    } catch (error) {
      if (!cancelled)
        console.warn("Unable to initialize overlay scrollbars; using native scrollbars.", error)
    }
  }
  void initialize()
  return () => {
    cancelled = true
    destroy?.()
  }
}
/** Create under the element's owner so delayed refs and disposal share its lifetime. */
export function overlayScrollbarsRef(): (element: HTMLElement) => void {
  return useOverlayScrollbars()
}
export function useOverlayScrollbars<T extends HTMLElement>(ref?: Ref<T> | {
  current: T | null
}): (element: T) => void {
  const [element, setElement] = createSignal<T | null>(null, { ownedWrite: true })
  createEffect(element, node => initializeOverlayScrollbars(node))
  return (next) => {
    setElement(() => next)
    if (typeof ref === "function")
      ref(next)
    else if (ref && "current" in ref)
      ref.current = next
  }
}
