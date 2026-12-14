import type { MotionValue } from "motion"
import { useScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"
import { prefersReducedMotion } from "@newsnext/ui/lib/animate"
import { useLocation, useRouter, useSearch } from "@tanstack/solid-router"
import { motionValue, springValue } from "motion"
import { createEffect, createMemo, createSignal, onSettled } from "solid-js"
import { currentBoard as storeCurrentBoard } from "@/store/board"

const SCROLL_THRESHOLD_VIEWPORT_RATIO = 0.1
const PROGRESS_SPRING = { stiffness: 400, damping: 40 }
export interface HeaderProgressState {
  handleScrollToTop: (event: MouseEvent) => void
  isAtTop: boolean
  isNextLayer: boolean
  opacity: MotionValue<number>
  scrollYProgress: MotionValue<number>
}
export function useHeaderProgress(): HeaderProgressState {
  const scrollProgress = useScrollProgressContext()
  const router = useRouter()
  const routeHref = useLocation({ select: location => location.href })
  const currentBoard = storeCurrentBoard
  const search = useSearch({ strict: false })
  const isNextLayer = createMemo(() => (search().layer ?? currentBoard()?.layer) === "next")
  const [isAtTop, setIsAtTop] = createSignal(true)
  const isAtTopRef = { current: true }
  const opacity = motionValue(0)
  const scrollYProgress = motionValue(0)
  // Smooth the island only; Board scroll restoration remains instant.
  const smoothOpacity = springValue(opacity, PROGRESS_SPRING)
  const smoothScrollYProgress = springValue(scrollYProgress, PROGRESS_SPRING)
  onSettled(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)")
    const finish = () => {
      if (preference.matches) {
        smoothOpacity.jump(opacity.get())
        smoothScrollYProgress.jump(scrollYProgress.get())
      }
    }
    preference.addEventListener("change", finish)
    finish()
    return () => {
      preference.removeEventListener("change", finish)
      smoothOpacity.destroy()
      smoothScrollYProgress.destroy()
      opacity.destroy()
      scrollYProgress.destroy()
    }
  })
  const syncProgress = (container: HTMLElement | null) => {
    if (!container)
      return
    const scrollTop = container.scrollTop
    const threshold = window.innerHeight * SCROLL_THRESHOLD_VIEWPORT_RATIO
    const nextIsAtTop = scrollTop < threshold
    const scrollRange = container.scrollHeight - container.clientHeight
    if (nextIsAtTop !== isAtTopRef.current) {
      isAtTopRef.current = nextIsAtTop
      setIsAtTop(nextIsAtTop)
    }
    opacity.set(nextIsAtTop ? 0 : Math.min((scrollTop - threshold) / threshold, 1))
    scrollYProgress.set(scrollRange > 0
      ? Math.min(Math.max(scrollTop / scrollRange, 0), 1)
      : 0)
  }
  const handleScrollToTop = (event: MouseEvent) => {
    event.stopPropagation()
    scrollProgress.rootScrollContainerRef.current?.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "instant" : "smooth" })
  }
  createEffect(() => [isNextLayer(), scrollProgress.rootScrollContainer, routeHref(), router, syncProgress] as const, ([_isNextLayer, currentRootScrollContainer, _routeHref, currentRouter, currentSyncProgress]) => {
    const container = currentRootScrollContainer
    if (!container)
      return
    const handleScroll = () => currentSyncProgress(container)
    const resizeObserver = new ResizeObserver(handleScroll)
    handleScroll()
    container.addEventListener("scroll", handleScroll, { passive: true })
    resizeObserver.observe(container)
    if (container.firstElementChild) {
      resizeObserver.observe(container.firstElementChild)
    }
    let animationFrameId = 0
    const syncOnNextFrame = () => {
      window.cancelAnimationFrame(animationFrameId)
      animationFrameId = window.requestAnimationFrame(handleScroll)
    }
    syncOnNextFrame()
    window.addEventListener("pageshow", syncOnNextFrame)
    let disposed = false
    const unsubscribeFromRendered = currentRouter.subscribe("onRendered", () => {
      queueMicrotask(() => {
        if (!disposed)
          handleScroll()
      })
    })
    return () => {
      disposed = true
      window.cancelAnimationFrame(animationFrameId)
      window.removeEventListener("pageshow", syncOnNextFrame)
      container.removeEventListener("scroll", handleScroll)
      resizeObserver.disconnect()
      unsubscribeFromRendered()
    }
  })
  return {
    handleScrollToTop,
    get isAtTop() {
      return isAtTop()
    },
    get isNextLayer() {
      return isNextLayer()
    },
    get opacity() {
      return smoothOpacity
    },
    get scrollYProgress() {
      return smoothScrollYProgress
    },
  }
}
