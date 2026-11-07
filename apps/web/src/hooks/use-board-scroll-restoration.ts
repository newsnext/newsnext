import type { BoardLayer } from "@/lib/board"
import { useScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"
import { createEffect, createMemo, createSignal } from "solid-js"
import { isDesktopStarting } from "@/lib/desktop/index"

interface BoardScrollRestorationOptions {
  boardId: string
  layer: BoardLayer
  viewKey: string
  contentReady: boolean
  onReady?: (viewKey: string) => void
}
function readPosition(key: string): [
  number,
  number,
] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? "null")
    if (Array.isArray(value) && value.length === 2
      && typeof value[0] === "number" && Number.isFinite(value[0]) && value[0] >= 0
      && typeof value[1] === "number" && Number.isFinite(value[1]) && value[1] >= 0) {
      return [value[0], value[1]]
    }
  } catch {
    // Unavailable storage or malformed positions should not block the view.
  }
  return [0, 0]
}
export function useBoardScrollRestoration(options: BoardScrollRestorationOptions) {
  const scrollProgress = useScrollProgressContext()
  const [readyViewKey, setReadyViewKey] = createSignal<string>()
  const storageKey = createMemo(() => `newsnext:board-scroll:${JSON.stringify([options.boardId, options.layer])}`)
  createEffect(() => [options.contentReady, scrollProgress.rootScrollContainer, storageKey(), options.viewKey, options.onReady] as const, ([currentContentReady, currentRootScrollContainer, currentStorageKey, currentViewKey, onReady]) => {
    if (!currentContentReady || !currentRootScrollContainer)
      return
    let position = readPosition(currentStorageKey)
    let settled = false
    const capturePosition = () => {
      position = [currentRootScrollContainer!.scrollLeft, currentRootScrollContainer!.scrollTop]
    }
    const savePosition = () => {
      // An incoming view interrupted before settling must not overwrite the saved position.
      if (!settled)
        return
      try {
        sessionStorage.setItem(currentStorageKey, JSON.stringify(position))
      } catch {
        // Storage may be unavailable or full.
      }
    }
    const settle = (): void => {
      // Departing views have been pinned by this frame. Restore before revealing
      // the incoming view, so its scroll cannot move the outgoing geometry.
      currentRootScrollContainer.scrollTo({ behavior: "instant", left: position[0], top: position[1] })
      settled = true
      capturePosition()
      currentRootScrollContainer!.addEventListener("scroll", capturePosition, { passive: true })
      setReadyViewKey(currentViewKey)
      onReady?.(currentViewKey)
    }
    // Hidden native windows can suspend animation frames before first display.
    const hiddenStartup = isDesktopStarting()
    const frameId = hiddenStartup ? window.setTimeout(settle, 0) : window.requestAnimationFrame(settle)
    window.addEventListener("pagehide", savePosition)
    return () => {
      if (hiddenStartup)
        window.clearTimeout(frameId)
      else
        window.cancelAnimationFrame(frameId)
      currentRootScrollContainer!.removeEventListener("scroll", capturePosition)
      window.removeEventListener("pagehide", savePosition)
      // Commit the last observed position, before outgoing layout can clamp scroll.
      savePosition()
    }
  })
  return createMemo(() => readyViewKey() === options.viewKey)
}
