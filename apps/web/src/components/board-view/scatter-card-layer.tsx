import type { ParentProps } from "solid-js"
import { useScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"
import { animateElement, prefersReducedMotion } from "@newsnext/ui/lib/animate"
import { cn } from "@newsnext/ui/lib/utils"
import { createEffect, createMemo, onSettled } from "solid-js"

const TRANSITION_DURATION_MS = 480
const OPENING_PHASE_MS = TRANSITION_DURATION_MS / 3
const SCROLL_UNLOCK_MS = OPENING_PHASE_MS / 2
const LONG_FRAME_MS = 50
const FRAME_MS = 1000 / 60
const TRANSITION_OPTIONS: KeyframeAnimationOptions = {
  duration: TRANSITION_DURATION_MS,
  easing: "cubic-bezier(0.4, 0, 0.2, 1)",
  fill: "both",
}
const ENTRANCE_PHASE_OFFSET_MS = 180
const SCATTER_STAGGER_MS = 15
const HORIZONTAL_EXIT_PADDING = 80
const SHORT_DISTANCE_RATIO = 0.3
export interface BoardTransitionTimeline {
  startTime: number | null
  entranceDelay: number
  opening?: { stalled: boolean, departing: Animation[] }
}
export function createBoardTransitionTimeline(liveCards: boolean, previous?: BoardTransitionTimeline): BoardTransitionTimeline {
  // A switch can arrive while the first cards are still waiting for raster.
  // Carry the slow-frame guard across that interruption, never the old clock.
  const stalled = previous?.opening?.stalled ?? false
  return {
    startTime: null,
    entranceDelay: 0,
    opening: liveCards && (!previous || stalled) ? { stalled, departing: [] } : undefined,
  }
}
interface ScatterCardLayerProps {
  class?: string
  itemSelector: string
  onEnterComplete: () => void
  onExitComplete: () => void
  ready: boolean
  state: "active" | "outgoing"
  timeline: BoardTransitionTimeline
}
interface Bounds {
  bottom: number
  left: number
  right: number
  top: number
}
function getVisibleBounds(rect: DOMRect, viewport?: DOMRect): Bounds {
  return {
    top: Math.max(rect.top, 0, viewport?.top ?? 0),
    right: Math.min(rect.right, window.innerWidth, viewport?.right ?? window.innerWidth),
    bottom: Math.min(rect.bottom, window.innerHeight, viewport?.bottom ?? window.innerHeight),
    left: Math.max(rect.left, 0, viewport?.left ?? 0),
  }
}
function isVisible(rect: DOMRect, bounds: Bounds): boolean {
  return rect.bottom > bounds.top
    && rect.top < bounds.bottom
    && rect.right > bounds.left
    && rect.left < bounds.right
}
function getHorizontalExitOffset(rect: DOMRect, bounds: Bounds, index: number): number {
  const centerX = (bounds.left + bounds.right) / 2
  const itemCenterX = rect.left + rect.width / 2
  const isCentered = Math.abs(itemCenterX - centerX) < 1
  const exitsLeft = itemCenterX < centerX || (isCentered && index % 2 === 0)
  return exitsLeft
    ? bounds.left - rect.right - HORIZONTAL_EXIT_PADDING
    : bounds.right - rect.left + HORIZONTAL_EXIT_PADDING
}
interface LayerMotion {
  state: ScatterCardLayerProps["state"]
  animations: Animation[]
}
function playAnimations(animations: Animation[], startTime?: number) {
  for (const animation of animations) {
    if (animation.playState !== "paused")
      continue
    animation.play()
    if (startTime !== undefined)
      animation.startTime = startTime
  }
}
function playLayer(root: HTMLDivElement, motion: LayerMotion, timeline: BoardTransitionTimeline) {
  const timelineTime = document.timeline.currentTime
  timeline.startTime ??= typeof timelineTime === "number" ? timelineTime : performance.now()
  const opening = timeline.opening
  if (!opening)
    return playAnimations(motion.animations, timeline.startTime)
  // The arriving layer advances both groups from one frame callback.
  if (motion.state === "outgoing")
    return

  const initial = !opening.departing.length
  const group = initial ? motion.animations : [...opening.departing, ...motion.animations]
  const handoffAt = timeline.entranceDelay + OPENING_PHASE_MS
  let frame: number
  let previous = timeline.startTime
  let elapsed = 0
  let recoveryDeadline: number | undefined
  let resumeAt = 0
  const advance = (now: number) => {
    const delta = now - previous
    previous = now
    if (delta >= LONG_FRAME_MS) {
      // Cold raster work comes in bursts. Only wait at the leading edge,
      // after a severe or repeated stall, and bound the wait on slow displays.
      if (initial && elapsed >= SCROLL_UNLOCK_MS && (opening.stalled || delta >= OPENING_PHASE_MS)) {
        recoveryDeadline ??= now + 2 * TRANSITION_DURATION_MS
        resumeAt = Math.min(recoveryDeadline, now + TRANSITION_DURATION_MS / 2)
      }
      opening.stalled = true
    }
    if (now >= resumeAt) {
      const preparing = initial && elapsed < SCROLL_UNLOCK_MS
      elapsed += preparing || opening.stalled ? Math.min(delta, FRAME_MS) : delta
      if (preparing && elapsed >= SCROLL_UNLOCK_MS)
        root.removeAttribute("data-card-scroll-locked")
      for (const animation of group)
        animation.currentTime = elapsed
    }
    if (elapsed >= handoffAt || prefersReducedMotion()) {
      timeline.opening = undefined
      // Resume from the sampled position. Backdating startTime skips a frame
      // when Chromium moves the animation to the compositor.
      playAnimations(group)
      return
    }
    frame = requestAnimationFrame(advance)
  }
  frame = requestAnimationFrame(advance)
  return () => cancelAnimationFrame(frame)
}
function prepareLayerAnimations(root: HTMLDivElement, scrollContainer: HTMLElement | null, itemSelector: string, outgoing: boolean, previousAnimations: Animation[], timeline: BoardTransitionTimeline): Animation[] {
  // Capture the entrance before cancelling it so an interrupting exit
  // continues from the visible position instead of snapping back to the slot.
  const candidates = Array.from(root.querySelectorAll<HTMLElement>(itemSelector))
  const interrupted = previousAnimations.length > 0
  const currentRootOpacity = outgoing && interrupted ? getComputedStyle(root).opacity : "1"
  const currentFrames = outgoing && interrupted
    ? new Map(candidates.map((item) => {
        const style = getComputedStyle(item)
        return [item, { opacity: style.opacity, transform: style.transform }]
      }))
    : undefined
  previousAnimations.forEach(animation => animation.cancel())
  const rootRect = root.getBoundingClientRect()
  const bounds = getVisibleBounds(rootRect, scrollContainer?.getBoundingClientRect())
  // Read all resting geometry before pinning the root or starting animations.
  const items = candidates.flatMap((item) => {
    const rect = item.getBoundingClientRect()
    if (!isVisible(rect, bounds))
      return []
    const style = getComputedStyle(item)
    return [{ item, rect, opacity: style.opacity, transform: style.transform }]
  }).sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left)
  const firstRowTop = items[0]?.rect.top ?? 0
  const rowSpan = (items.at(-1)?.rect.top ?? firstRowTop) - firstRowTop
  if (outgoing) {
    // Incoming follows the same row order, one phase behind departure on the shared timeline.
    timeline.entranceDelay = items.length === 0 ? 0 : ENTRANCE_PHASE_OFFSET_MS
    // Pin the departing view before the incoming view restores shared scroll.
    const top = Math.max(0, bounds.top - rootRect.top)
    const right = Math.max(0, rootRect.right - bounds.right)
    const bottom = Math.max(0, rootRect.bottom - bounds.bottom)
    const left = Math.max(0, bounds.left - rootRect.left)
    Object.assign(root.style, {
      position: "fixed",
      top: `${rootRect.top}px`,
      left: `${rootRect.left}px`,
      width: `${rootRect.width}px`,
      height: `${rootRect.height}px`,
      clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px)`,
    })
  }
  const animations = items.map((item, index) => {
    const baseTransform = item.transform === "none" ? "" : item.transform
    const rowProgress = rowSpan > 0 ? (item.rect.top - firstRowTop) / rowSpan : 0
    const distanceProgress = outgoing ? rowProgress : 1 - rowProgress
    const distanceRatio = SHORT_DISTANCE_RATIO + (1 - SHORT_DISTANCE_RATIO) * distanceProgress
    const offsetX = getHorizontalExitOffset(item.rect, bounds, index) * distanceRatio
    const restingFrame = { opacity: item.opacity, transform: item.transform }
    const scatteredFrame = {
      opacity: 0,
      transform: `${baseTransform} translate3d(${offsetX}px, 0, 0)`,
    }
    const startFrame = currentFrames?.get(item.item) ?? (outgoing ? restingFrame : scatteredFrame)
    return animateElement(item.item, [startFrame, outgoing ? scatteredFrame : restingFrame], {
      ...TRANSITION_OPTIONS,
      delay: (outgoing ? 0 : timeline.entranceDelay) + (interrupted ? 0 : index * SCATTER_STAGGER_MS),
    })
  })
  if (animations.length === 0) {
    animations.push(animateElement(root, [{ opacity: outgoing ? currentRootOpacity : 0 }, { opacity: outgoing ? 0 : 1 }], TRANSITION_OPTIONS))
  }
  // Prepare both views before starting either one; scroll restoration can otherwise split their clocks.
  animations.forEach((animation) => {
    animation.pause()
    animation.currentTime = 0
  })
  return animations
}
export function ScatterCardLayer(props: ParentProps<ScatterCardLayerProps>) {
  const scrollProgress = useScrollProgressContext()
  let motion: LayerMotion | undefined
  let root: HTMLDivElement | undefined
  const completeTransition = (outgoing: boolean) => {
    if (!root)
      return
    root.style.visibility = outgoing ? "hidden" : "visible"
    root.dataset.cardTransitionState = outgoing ? "exited" : "entered"
    if (outgoing) {
      props.onExitComplete()
    } else {
      root.removeAttribute("data-card-scroll-locked")
      props.onEnterComplete()
    }
  }
  createEffect(() => ({
    itemSelector: props.itemSelector,
    ready: props.ready,
    scrollContainer: scrollProgress.rootScrollContainerRef.current,
    state: props.state,
    timeline: props.timeline,
  }), ({ itemSelector, ready, scrollContainer, state, timeline }) => {
    const outgoing = state === "outgoing"
    if (!root || (!outgoing && !ready))
      return
    if (prefersReducedMotion()) {
      if (!ready)
        return
      timeline.opening = undefined
      motion?.animations.forEach(animation => animation.cancel())
      motion = { state, animations: [] }
      completeTransition(outgoing)
      return
    }
    if (motion?.state !== state) {
      root.dataset.cardTransitionState = outgoing ? "exiting" : "entering"
      if (outgoing)
        root.setAttribute("data-card-scroll-locked", "")
      const animations = prepareLayerAnimations(root, scrollContainer, itemSelector, outgoing, motion?.animations ?? [], timeline)
      if (outgoing && timeline.opening)
        timeline.opening.departing = animations
      const nextMotion = { state, animations }
      motion = nextMotion
      root.style.visibility = "visible"
      void Promise.allSettled(animations.map(animation => animation.finished)).then(() => {
        if (motion !== nextMotion)
          return
        if (!outgoing) {
          nextMotion.animations = []
          animations.forEach(animation => animation.cancel())
        }
        completeTransition(outgoing)
      })
    }
    if (ready && motion.animations.length)
      return playLayer(root, motion, timeline)
  })
  onSettled(() => () => {
    motion?.animations.forEach(animation => animation.cancel())
    motion = undefined
  })
  const inactive = createMemo(() => props.state === "outgoing" || !props.ready)
  return (
    // Starts hidden until resting geometry is measured; preparation reveals the view before playback.
    <div
      ref={(element) => {
        root = element
      }}
      data-active-layer={props.state === "active" ? "" : undefined}
      data-card-transition-state="pending"
      data-card-scroll-locked=""
      style={{ visibility: "hidden" }}
      inert={inactive()}
      aria-hidden={inactive() ? "true" : "false"}
      class={cn(inactive() && "pointer-events-none", props.class)}
    >
      {props.children}
    </div>
  )
}
