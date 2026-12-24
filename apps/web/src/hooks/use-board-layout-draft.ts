import type { SortableData } from "@/lib/board/sortable-data"
import type { Accessor } from "solid-js"
import { isEqual } from "es-toolkit"
import { createMemo, createSignal } from "solid-js"

interface LayoutEdit<T> {
  saved: T[]
  enabled: boolean
  preview?: T[]
  error?: string
}

export interface LayoutMove<T> {
  source: T[]
  original: T[]
  index: number
  preview: (destination?: number) => void
  drop: (inside: boolean) => void
}

// Both layouts preview locally until the daemon publishes the new order.
// An updated layout or a departing visit retires every edit based on the old one.
export function useBoardLayoutDraft<T>(read: Accessor<T[]>, enabled: Accessor<boolean>, failure: () => string) {
  const saved = createMemo(() => [...read()], { equals: isEqual })
  const [edit, setEdit] = createSignal<LayoutEdit<T>>(() => ({ saved: saved(), enabled: enabled() }))
  const source = createMemo(() => edit().enabled ? edit().saved : undefined)
  const items = createMemo(() => edit().preview ?? edit().saved)
  async function commit(next: T[], save: () => Promise<unknown>) {
    if (!source()) return
    const change = { ...edit(), preview: next, error: undefined }
    setEdit(change)
    let error: string | undefined
    try {
      await save()
    } catch (cause) {
      error = cause instanceof Error ? cause.message : failure()
    }
    // A later drag, resize or external update may already own the preview.
    setEdit(current => current === change ? { ...current, preview: undefined, error } : current)
  }
  function beginMove(target: SortableData, key: (item: T) => string, save: (id: string, beforeId: string | null) => Promise<unknown>): LayoutMove<T> | undefined {
    const base = source()
    if (!base) return
    const original = items()
    const index = original.findIndex(item => key(item) === target.id)
    if (index < 0) return
    let destination = index
    let next = original
    // Reorder the original items only. Coordinates and mobile height limits belong to rendering.
    return {
      source: base,
      original,
      index,
      preview(to = index) {
        if (to === destination || base !== source() || target.signal.aborted) return
        destination = to
        next = original
        if (to !== index) {
          next = original.slice()
          next.splice(to, 0, ...next.splice(index, 1))
        }
        setEdit(current => ({ ...current, preview: next, error: undefined }))
      },
      drop(inside) {
        if (base !== source()) return
        if (!inside || destination === index || target.signal.aborted) {
          setEdit(current => ({ ...current, preview: undefined }))
          return
        }
        const anchor = next[destination + 1]
        void commit(next, () => save(target.id, anchor === undefined ? null : key(anchor)))
      },
    }
  }
  return {
    source,
    items,
    beginMove,
    commit,
    get error() {
      return edit().error
    },
  }
}
