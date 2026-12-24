import type { BoardItemTarget } from "@/lib/board/board-item"
import { draggable } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import { createContext, createEffect, createMemo, createSignal, useContext } from "solid-js"
import { canDragCardHeader, generateCardDragPreview } from "@/components/card-shell/drag-preview"
import { getSortableData } from "@/lib/board/sortable-data"

export const SortableContext = createContext<string | null>(null)

export function useSortable(item: () => BoardItemTarget | undefined) {
  const contextId = useContext(SortableContext)
  const target = createMemo(item)
  const [handleRef, setHandleRef] = createSignal<HTMLElement | null>(null)
  const [nodeRef, setNodeRef] = createSignal<HTMLElement | null>(null)
  createEffect(() => [target(), handleRef(), nodeRef()] as const, ([current, dragHandle, element]) => {
    // A snapshot change can detach the previous header before its ref clears.
    if (!contextId || !current || !dragHandle || !element?.contains(dragHandle)) return
    // Native drags can outlive their source. Invalidate the payload for all drop targets.
    let gesture: AbortController | undefined
    const release = draggable({
      element,
      dragHandle,
      canDrag: canDragCardHeader,
      getInitialData() {
        gesture = new AbortController()
        return getSortableData(current, contextId, gesture.signal)
      },
      onGenerateDragPreview: generateCardDragPreview,
      onDrop() {
        gesture = undefined
      },
    })
    return () => {
      gesture?.abort()
      release()
    }
  })
  return {
    setNodeRef,
    get dragHandleRef() {
      return contextId && target() ? setHandleRef : undefined
    },
  }
}
