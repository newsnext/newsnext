import type { SortableKind } from "@/lib/board/sortable-data"
import { draggable } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import { preserveOffsetOnSource } from "@atlaskit/pragmatic-drag-and-drop/utils/preserve-offset-on-source"
import { setCustomNativeDragPreview } from "@atlaskit/pragmatic-drag-and-drop/utils/set-custom-native-drag-preview"
import { createContext, createEffect, createSignal, useContext } from "solid-js"
import { getSortableData } from "@/lib/board"

export const SortableContext = createContext<string | null>(null)
interface SortableProps {
  kind?: SortableKind
  boardId?: string
  liveWidgetId?: string
  canDrag?: (target: Element | null) => boolean
  enabled?: boolean
  id: string
  onGenerateDragPreview?: (args: {
    container: HTMLElement
    element: HTMLElement
  }) => void | (() => void)
}
export function useSortable(options: SortableProps) {
  const cardId = useContext(SortableContext)
  const [handleRef, setHandleRef] = createSignal<HTMLElement | null>(null)
  const [nodeRef, setNodeRef] = createSignal<HTMLElement | null>(null)
  createEffect(() => [options.boardId, options.liveWidgetId, options.canDrag, options.enabled, handleRef(), options.id, cardId, options.kind, nodeRef(), options.onGenerateDragPreview] as const, ([currentBoardId, currentLiveWidgetId, currentCanDrag, currentEnabled, currentHandleRef, currentId, currentCardId, currentKind, currentNodeRef, currentOnGenerateDragPreview]) => {
    if ((currentEnabled ?? true) && currentHandleRef && currentNodeRef && currentCardId) {
      return draggable({
        element: currentNodeRef!,
        dragHandle: currentHandleRef!,
        // Hit-test at pointer coords: the handle child under cursor differs from the drag element, so plain target checks misfire.
        canDrag: currentCanDrag
          ? drag => currentCanDrag!(document.elementFromPoint(drag.input.clientX, drag.input.clientY))
          : undefined,
        getInitialData: () => getSortableData({ id: currentId, cardId: currentCardId, kind: currentKind ?? "card", boardId: currentBoardId, liveWidgetId: currentLiveWidgetId }),
        onGenerateDragPreview(event) {
          setCustomNativeDragPreview({
            getOffset: preserveOffsetOnSource({
              element: currentNodeRef!,
              input: event.location.current.input,
            }),
            render(preview) {
              return currentOnGenerateDragPreview?.({
                container: preview.container,
                element: currentNodeRef!,
              })
            },
            nativeSetDragImage: event.nativeSetDragImage,
          })
        },
      })
    }
  })
  return {
    setHandleRef,
    setNodeRef,
  }
}
