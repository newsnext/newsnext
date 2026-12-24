import type { ElementEventBasePayload } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import type { ElementDragType, MonitorArgs } from "@atlaskit/pragmatic-drag-and-drop/types"
import type { ParentProps } from "solid-js"
import type { BoardItemKind } from "@/lib/board/board-item"
import { autoScrollForElements } from "@atlaskit/pragmatic-drag-and-drop-auto-scroll/element"
import { dropTargetForElements, monitorForElements } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import { combine } from "@atlaskit/pragmatic-drag-and-drop/utils/combine"
import { createEffect, createUniqueId } from "solid-js"
import { isSortableData } from "@/lib/board"
import { SortableContext } from "./use-sortable"

type MonitorCallbacks = Pick<MonitorArgs<ElementDragType>, "onDragStart" | "onDrag" | "onDrop">
type ContextProps = MonitorCallbacks & {
  kind: BoardItemKind
  dropTargetRef?: {
    current: HTMLElement | null
  }
  verticalScrollRef?: {
    current: HTMLElement | null
  }
  horizontalScrollRef?: {
    current: HTMLElement | null
  }
  scrollSpeed?: "standard" | "fast"
}
export function DndContext(props: ParentProps<ContextProps>) {
  const contextId = createUniqueId()
  createEffect(() => [props.dropTargetRef, props.horizontalScrollRef, props.kind, props.scrollSpeed, props.verticalScrollRef] as const, ([currentDropTargetRef, currentHorizontalScrollRef, currentKind, currentScrollSpeed, currentVerticalScrollRef]) => {
    const dropTarget = currentDropTargetRef?.current
    // A context only monitors its own drags (kind + context ID); cross-layer drops and scroll stay isolated.
    const ownsDrag = (event: Pick<ElementEventBasePayload, "source">) => isSortableData(event.source.data, currentKind)
      && event.source.data.contextId === contextId
    const monitorCleanup = monitorForElements({
      canMonitor: ownsDrag,
      onDragStart: event => props.onDragStart?.(event),
      onDrag: event => props.onDrag?.(event),
      onDrop: event => props.onDrop?.(event),
    })
    if (!dropTarget)
      return monitorCleanup
    return combine(monitorCleanup, ...([
      [currentVerticalScrollRef?.current, "vertical"],
      [currentHorizontalScrollRef?.current, "horizontal"],
    ] as const).flatMap(([element, axis]) => element
      ? [autoScrollForElements({
          element,
          canScroll: ownsDrag,
          getAllowedAxis: () => axis,
          getConfiguration: () => ({ maxScrollSpeed: currentScrollSpeed ?? "standard" }),
        })]
      : []), dropTargetForElements({
      element: dropTarget,
      canDrop: ownsDrag,
    }))
  })
  return (
    <SortableContext value={contextId}>
      {props.children}
    </SortableContext>
  )
}
