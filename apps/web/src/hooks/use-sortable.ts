import { draggable } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import { createContext, createEffect, createSignal, useContext } from "solid-js"
import { canDragCardHeader, generateCardDragPreview } from "@/components/card-shell/drag-preview"
import { getSortableData } from "@/lib/board/sortable-data"

export const SortableContext = createContext<string | null>(null)
type SortableItem = { kind: "card", id: string } | { kind: "widget", id: string, boardId: string }

export function useSortable(item: () => SortableItem | undefined) {
  const contextId = useContext(SortableContext)
  const [handleRef, setHandleRef] = createSignal<HTMLElement | null>(null)
  const [nodeRef, setNodeRef] = createSignal<HTMLElement | null>(null)
  createEffect(() => [item(), handleRef(), nodeRef()] as const, ([target, dragHandle, element]) => {
    if (!contextId || !target || !dragHandle || !element) return
    return draggable({
      element,
      dragHandle,
      canDrag: canDragCardHeader,
      getInitialData: () => getSortableData({
        ...target,
        cardId: contextId,
        liveWidgetId: target.kind === "widget" ? target.id : undefined,
      }),
      onGenerateDragPreview: generateCardDragPreview,
    })
  })
  return { setHandleRef, setNodeRef }
}
