import type { ElementEventBasePayload } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import type { ElementDragType, MonitorArgs } from "@atlaskit/pragmatic-drag-and-drop/types"
import type { ParentProps } from "solid-js"
import type { SortableKind } from "@/lib/board/sortable-data"
import { autoScrollForElements } from "@atlaskit/pragmatic-drag-and-drop-auto-scroll/element"
import { dropTargetForElements, monitorForElements } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import { combine } from "@atlaskit/pragmatic-drag-and-drop/utils/combine"
import { createEffect, createUniqueId, omit } from "solid-js"
import { isSortableData } from "@/lib/board"
import { SortableContext } from "./use-sortable"

type MonitorCallbacks = Pick<MonitorArgs<ElementDragType>, "onDragStart" | "onDrag" | "onDrop">
type ContextProps = MonitorCallbacks & {
  kind?: SortableKind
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
type MonitorCallbackArgs<Key extends keyof MonitorCallbacks> = Parameters<NonNullable<MonitorCallbacks[Key]>>[0]
export function DndContext(props: ParentProps<ContextProps>) {
  const rest = omit(props, "children", "dropTargetRef", "kind", "verticalScrollRef", "horizontalScrollRef", "scrollSpeed")
  const cardId = createUniqueId()
  // Read the latest callbacks when a drag event arrives.
  const handleDragStart = (args: MonitorCallbackArgs<"onDragStart">) => {
    rest.onDragStart?.(args)
  }
  const handleDrag = (args: MonitorCallbackArgs<"onDrag">) => {
    rest.onDrag?.(args)
  }
  const handleDrop = (args: MonitorCallbackArgs<"onDrop">) => {
    rest.onDrop?.(args)
  }
  createEffect(() => [props.dropTargetRef, props.horizontalScrollRef, cardId, props.kind, props.scrollSpeed, props.verticalScrollRef] as const, ([currentDropTargetRef, currentHorizontalScrollRef, currentCardId, currentKind, currentScrollSpeed, currentVerticalScrollRef]) => {
    const dropTarget = currentDropTargetRef?.current
    // A context only monitors its own drags (kind + context ID); cross-layer drops and scroll stay isolated.
    const ownsDrag = (event: Pick<ElementEventBasePayload, "source">) => isSortableData(event.source.data, currentKind ?? "card")
      && event.source.data.cardId === currentCardId
    const monitorCleanup = monitorForElements({
      canMonitor: ownsDrag,
      onDragStart: handleDragStart,
      onDrag: handleDrag,
      onDrop: handleDrop,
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
    <SortableContext value={cardId}>
      {props.children}
    </SortableContext>
  )
}
