import type { Accessor } from "solid-js"
import { createContext, createEffect, createMemo, createSignal, untrack, useContext } from "solid-js"
import { finishOnReducedMotion } from "./animate"

interface FloatingPresenceProps {
  open?: boolean
  defaultOpen?: boolean
  forceMount?: boolean
  onOpenChange?: (open: boolean) => void
}
interface FloatingPresence {
  open: Accessor<boolean>
  present: Accessor<boolean>
  changeOpen: (open: boolean) => void
  contentRef: (element: HTMLElement) => void
  overlayRef: (element: HTMLElement) => void
}
export const FloatingPresenceContext = createContext<FloatingPresence | null>(null)
export const useFloatingPresence = () => useContext(FloatingPresenceContext)

function animationTime(element: HTMLElement | undefined): number {
  if (!element?.isConnected)
    return 0
  const style = getComputedStyle(element)
  if (!style.animationName || style.animationName === "none")
    return 0
  const milliseconds = (value: string) => (Number.parseFloat(value) || 0) * (value.trim().endsWith("ms") ? 1 : 1000)
  const durations = style.animationDuration.split(",").map(milliseconds)
  const delays = style.animationDelay.split(",").map(milliseconds)
  return Math.max(0, ...durations.map((duration, index) => duration + (delays[index % delays.length] ?? 0)))
}

/** Keep the same content owner through its CSS exit, including interrupted closes. */
export function createFloatingPresence(props: FloatingPresenceProps): FloatingPresence {
  const [localOpen, setLocalOpen] = createSignal(untrack(() => props.defaultOpen ?? false))
  const open = createMemo(() => props.open ?? localOpen())
  const [present, setPresent] = createSignal<boolean>(previous => open() || previous || false)
  let content: HTMLElement | undefined
  let overlay: HTMLElement | undefined
  createEffect(open, (isOpen, wasOpen) => {
    if (isOpen || !wasOpen)
      return
    const duration = Math.max(animationTime(content), animationTime(overlay))
    if (duration === 0) {
      setPresent(false)
      return
    }
    let cancelled = false
    const animations = [content, overlay].flatMap(element => element?.getAnimations?.().filter(animation => Number.isFinite(animation.effect?.getComputedTiming().iterations)) ?? [])
    // Allow the browser to finish playback, but bound stalled animation promises.
    const timeout = setTimeout(setPresent, animations.length ? Math.max(1000, duration) : duration, false)
    if (animations.length) {
      void Promise.allSettled(animations.map(animation => animation.finished)).then(() => {
        if (!cancelled)
          setPresent(false)
      })
    }
    const stop = finishOnReducedMotion(() => setPresent(false))
    return () => {
      cancelled = true
      clearTimeout(timeout)
      stop()
    }
  })
  return {
    open,
    present() {
      const mounted = present()
      return Boolean(props.forceMount || (!open() && mounted))
    },
    changeOpen(next) {
      setLocalOpen(next)
      props.onOpenChange?.(next)
    },
    contentRef: (element) => {
      content = element
    },
    overlayRef: (element) => {
      overlay = element
    },
  }
}
