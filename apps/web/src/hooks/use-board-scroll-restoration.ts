import type { BoardLayer } from "@/lib/board"
import { useScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"
import { createEffect, createMemo, createSignal } from "solid-js"
import { persistedSettings } from "@/store/settings"

const positionPrefix = "newsnext:board-scroll:"
const positionKey = (boardId: string, layer: BoardLayer) => `${positionPrefix}${JSON.stringify([boardId, layer])}`

interface BoardScrollRestorationOptions {
  boardId: string
  layer: BoardLayer
  viewKey: string
  contentReady: boolean
  onReady?: (viewKey: string) => void
}
function layerViewport(root: HTMLElement) {
  return root.querySelector<HTMLElement>("[data-active-layer] .board-scroll-row")
}
function applyPosition(root: HTMLElement, left: number, top: number) {
  const row = layerViewport(root)
  root.scrollTo({ behavior: "instant", left: row ? 0 : left, top })
  row?.scrollTo({ behavior: "instant", left })
}
export function resetBoardScrollPosition(boardId: string, layer: BoardLayer, activeRoot: HTMLElement | null) {
  try {
    sessionStorage.removeItem(positionKey(boardId, layer))
  } catch {
    // Storage may be unavailable.
  }
  if (activeRoot) applyPosition(activeRoot, 0, 0)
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
function clearPositions() {
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index)
      if (key?.startsWith(positionPrefix))
        sessionStorage.removeItem(key)
    }
  } catch {
    // Storage may be unavailable.
  }
}

export function useBoardScrollRestoration(options: BoardScrollRestorationOptions) {
  const scroll = useScrollProgressContext()
  const [readyViewKey, setReadyViewKey] = createSignal<string>()
  const ready = createMemo(() => readyViewKey() === options.viewKey)
  const storageKey = createMemo(() => positionKey(options.boardId, options.layer))
  const remember = () => persistedSettings().appearance.rememberBoardScrollPosition

  // Restore once after the outgoing view is pinned. Toggling memory must not move this view.
  createEffect(() => [options.contentReady, scroll.rootScrollContainer, storageKey(), options.viewKey, options.onReady] as const, ([contentReady, root, key, viewKey, onReady]) => {
    if (!contentReady || !root) return
    const frame = window.requestAnimationFrame(() => {
      const [left, top] = remember() ? readPosition(key) : [0, 0]
      applyPosition(root, left, top)
      setReadyViewKey(viewKey)
      onReady?.(viewKey)
    })
    return () => window.cancelAnimationFrame(frame)
  })

  createEffect(() => {
    const enabled = remember()
    const root = enabled && ready() ? scroll.rootScrollContainer : null
    return { enabled, root, key: root && storageKey() }
  }, ({ enabled, root, key }) => {
    if (!enabled) return clearPositions()
    if (!root || !key) return
    const row = layerViewport(root)
    const horizontal = row ?? root
    let left = horizontal.scrollLeft
    let top = root.scrollTop
    const capture = () => {
      left = horizontal.scrollLeft
      top = root.scrollTop
    }
    const save = () => {
      try {
        sessionStorage.setItem(key, JSON.stringify([left, top]))
      } catch {
        // Storage may be unavailable or full.
      }
    }
    row?.addEventListener("scroll", capture, { passive: true })
    root.addEventListener("scroll", capture, { passive: true })
    window.addEventListener("pagehide", save)
    return () => {
      row?.removeEventListener("scroll", capture)
      root.removeEventListener("scroll", capture)
      window.removeEventListener("pagehide", save)
      // The outgoing layout may have already clamped the scroll offset.
      save()
    }
  })
  return ready
}
