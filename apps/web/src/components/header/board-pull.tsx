import type { Board } from "@/lib/board"
import { PhCaretDown } from "@newsnext/ui/components/icons"
import { useScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"
import { prefersReducedMotion } from "@newsnext/ui/lib/animate"
import { createEffect, createSignal } from "solid-js"

const wheelEndDelay = 160
const touchDistance = 84
const touchHoldDelay = 180
const touchHoldSlop = 10
const wheelDistance = 180
const wheelJitter = 4
const wheelSmoothingMs = 32
const wheelSnapDistance = 0.005
// A slight retreat after crossing the threshold should not flip the cue back.
const retreatThreshold = 0.85

function canStart(root: HTMLElement, event: Event) {
  for (const element of event.composedPath()) {
    if (element === root) return true
    if (!(element instanceof HTMLElement)) continue
    if (event.type === "touchstart" && element.hasAttribute("data-board-nav")) return false
    if (element.matches("textarea, input, select, [contenteditable], [role=dialog], [role=menu]")) return false
    if (element.scrollHeight > element.clientHeight && /^(auto|scroll)$/.test(getComputedStyle(element).overflowY)) return false
  }
  return false
}

export function BoardPull(props: { previous: Board, next: Board, onOpen: (id: string) => void }) {
  const scroll = useScrollProgressContext()
  const [progress, setProgress] = createSignal(0)
  const [ready, setReady] = createSignal(false)
  const [input, setInput] = createSignal<"wheel" | "touch" | "idle">("idle")
  // Keep the departing label and color stable while navigation changes the neighbors.
  const [target, setTarget] = createSignal({ previous: false, name: "", color: "" })
  const offset = () => {
    const sign = target().previous ? -1 : 1
    if (input() === "idle") return ready() ? 0 : sign * 32
    const distance = Math.min(progress(), 1)
    const stretch = Math.max(0, progress() - 1)
    return sign * (32 * (1 - distance) ** 2 - 8 * stretch / (0.4 + stretch))
  }
  createEffect(() => [scroll.rootScrollContainer, props.previous.id, props.next.id] as const, ([container, previousId, nextId]) => {
    if (!container) return
    const root = container
    const atEdge = (direction: number) => root.clientHeight > 0 && (direction < 0
      ? root.scrollTop <= 1
      : root.scrollHeight - root.clientHeight - root.scrollTop <= 1)
    let direction = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let blocked = false
    let start: Touch | undefined
    let singleScreen = false
    let holdY = 0
    let amount = 0
    // Smooth the visual progress only. Release decisions use the raw distance.
    let frame: number | undefined
    let lastPaint = 0
    function paintWheel(now: number) {
      const remaining = (amount - progress()) * Math.exp(-Math.max(0, now - lastPaint) / wheelSmoothingMs)
      lastPaint = now
      if (remaining < wheelSnapDistance) {
        setProgress(amount)
        frame = undefined
        return
      }
      setProgress(amount - remaining)
      frame = requestAnimationFrame(paintWheel)
    }
    function update(value: number, holdPoint?: Touch) {
      if (!amount) {
        setReady(false)
        setProgress(0)
        const board = direction < 0 ? props.previous : props.next
        setTarget({ previous: direction < 0, name: board.name, color: board.color })
        setInput(start ? "touch" : "wheel")
      }
      amount = Math.min(value, start ? 2 : 1)
      if (start || prefersReducedMotion()) {
        setProgress(amount)
      } else if (frame === undefined) {
        lastPaint = performance.now()
        frame = requestAnimationFrame(paintWheel)
      }
      const reached = amount >= (ready() ? retreatThreshold : 1)
      if (!holdPoint) {
        setReady(reached)
        return
      }
      // With no vertical scroll range, distinguish a pause from a passing swipe.
      if (!reached) {
        clearTimeout(timer)
        timer = undefined
        setReady(false)
      } else if (!ready() && (!timer || Math.abs(holdPoint.clientY - holdY) > touchHoldSlop)) {
        clearTimeout(timer)
        holdY = holdPoint.clientY
        timer = setTimeout(() => setReady(true), touchHoldDelay)
      }
    }
    function hide(committed = false) {
      if (frame !== undefined) {
        cancelAnimationFrame(frame)
        frame = undefined
      }
      if (amount && !committed) {
        setReady(false)
        setProgress(0)
      }
      amount = 0
      setInput("idle")
    }
    function reset(committed: boolean) {
      clearTimeout(timer)
      timer = undefined
      direction = 0
      blocked = false
      start = undefined
      hide(committed)
    }
    const cancel = () => reset(false)
    function release() {
      // The departing cue stays ready during its fade, even after the pull ends.
      const open = amount > 0 && ready() && atEdge(direction)
      const id = direction < 0 ? previousId : nextId
      reset(open)
      if (open) props.onOpen(id)
    }
    function wheel(event: WheelEvent) {
      // A burst that reached an edge is still scrolling the current Board.
      if (start || !event.deltaY) return
      const sideways = Math.abs(event.deltaX) > Math.abs(event.deltaY)
      // Trackpads can send a few off-axis pixels at either end of a vertical swipe.
      if (event.deltaMode === 0 && !event.ctrlKey && !event.shiftKey
        && (sideways || (direction && Math.sign(event.deltaY) !== direction))
        && Math.max(Math.abs(event.deltaX), Math.abs(event.deltaY)) < wheelJitter) return
      const first = !timer
      if (first) direction = Math.sign(event.deltaY)
      clearTimeout(timer)
      timer = setTimeout(release, wheelEndDelay)
      // Keep the idle deadline, but don't force layout as new card rows mount.
      if (blocked) return
      if (event.ctrlKey || event.shiftKey || sideways || Math.sign(event.deltaY) !== direction
        || !atEdge(direction) || (first && !canStart(root, event))) {
        blocked = true
        if (amount) hide()
        return
      }
      if (amount === 1) return
      const pixels = Math.abs(event.deltaY) * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? wheelDistance : 1)
      update(amount + Math.min(pixels, wheelDistance / 2) / wheelDistance)
    }
    function touchStart(event: TouchEvent) {
      cancel()
      if (event.touches.length !== 1) return
      // Only a new gesture can pull past an edge reached by scrolling.
      const top = atEdge(-1)
      const bottom = atEdge(1)
      if ((!top && !bottom) || !canStart(root, event)) return
      singleScreen = top && bottom
      direction = singleScreen ? 0 : top ? -1 : 1
      start = event.touches[0]
    }
    function touchMove(event: TouchEvent) {
      if (!start) return
      const point = event.touches[0]
      if (!point || event.touches.length !== 1) return cancel()
      const distance = start.clientY - point.clientY
      if (!amount && Math.abs(distance) < 4 && Math.abs(start.clientX - point.clientX) < 4) return
      direction ||= Math.sign(distance)
      if (!atEdge(direction) || distance * direction <= 0 || Math.abs(start.clientX - point.clientX) > Math.abs(distance)) return cancel()
      update(Math.abs(distance) / touchDistance, singleScreen ? point : undefined)
    }
    function touchEnd() {
      if (start) release()
    }
    const controller = new AbortController()
    const options = { signal: controller.signal, passive: true }
    root.addEventListener("wheel", wheel, options)
    root.addEventListener("touchstart", touchStart, options)
    root.addEventListener("touchmove", touchMove, options)
    root.addEventListener("touchend", touchEnd, options)
    root.addEventListener("touchcancel", cancel, options)
    window.addEventListener("blur", cancel, options)
    return () => {
      controller.abort()
      cancel()
    }
  })
  return (
    <div
      aria-hidden="true"
      data-board-pull={input()}
      data-ready={ready() ? "" : undefined}
      class={`board-pull pointer-events-none fixed inset-x-0 mx-auto w-fit max-w-[90vw] ${target().previous ? "top-36 md:top-24" : "bottom-4"}`}
      style={{
        opacity: input() === "idle" ? 0 : Math.min(1, progress() * 2.5),
        transform: `translate3d(0, ${offset()}px, 0)`,
      }}
    >
      <div class={`primary-surface flex h-8 items-center gap-2 rounded-full bg-theme-500 px-2 text-sm text-white ${target().color}`}>
        <span class="board-pull-icon relative flex-center size-5 shrink-0 rounded-full">
          <svg class="absolute inset-0 size-full -rotate-90" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="10" opacity="0.3" />
            <circle cx="12" cy="12" r="10" pathLength="1" stroke-dasharray="1" stroke-dashoffset={ready() ? 0 : 1 - Math.min(1, progress())} stroke-linecap="round" />
          </svg>
          <PhCaretDown class={`size-3.5 ${ready() === target().previous ? "rotate-180" : ""}`} />
        </span>
        <span class="truncate font-semibold">{target().name}</span>
      </div>
    </div>
  )
}
