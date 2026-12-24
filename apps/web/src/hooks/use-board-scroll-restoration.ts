import type { BoardLayer } from "@/lib/board"
import { useScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"
import { createEffect, createMemo } from "solid-js"
import { persistedSettings } from "@/store/settings"

const positionPrefix = "newsnext:board-scroll:"
const positionKey = (boardId: string, layer: BoardLayer) => `${positionPrefix}${JSON.stringify([boardId, layer])}`

export interface BoardVisit {
  readonly boardId: string
  readonly layer: BoardLayer
}

interface BoardScrollRestorationOptions {
  visit: BoardVisit
  canRestore: boolean
  restored: boolean
  onReady: (visit: BoardVisit) => void
}
function layerViewport(root: HTMLElement) {
  return root.querySelector<HTMLElement>("[data-active-layer] .board-scroll-row")
}
function applyPosition(root: HTMLElement, left: number, top: number) {
  const row = layerViewport(root)
  root.scrollTo({ behavior: "instant", left: 0, top })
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
  const storageKey = createMemo(() => positionKey(options.visit.boardId, options.visit.layer))
  const remember = () => persistedSettings().appearance.rememberBoardScrollPosition

  // Restore once after the outgoing view is pinned. Toggling memory must not move this view.
  createEffect(() => [options.canRestore, scroll.rootScrollContainer, storageKey(), options.visit, options.onReady] as const, ([canRestore, root, key, visit, onReady]) => {
    if (!canRestore || !root) return
    const frame = window.requestAnimationFrame(() => {
      const [left, top] = remember() ? readPosition(key) : [0, 0]
      applyPosition(root, left, top)
      onReady(visit)
    })
    return () => window.cancelAnimationFrame(frame)
  })

  createEffect(() => {
    const enabled = remember()
    const root = enabled && options.restored ? scroll.rootScrollContainer : null
    return { enabled, root, key: root && storageKey() }
  }, ({ enabled, root, key }) => {
    if (!enabled) return clearPositions()
    if (!root || !key) return
    const row = layerViewport(root)
    let left = row?.scrollLeft ?? 0
    let top = root.scrollTop
    const capture = () => {
      left = row?.scrollLeft ?? 0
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
}
