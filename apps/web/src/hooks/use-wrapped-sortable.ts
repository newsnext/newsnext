import type { LayoutMove } from "./use-board-layout-draft"
import type { ElementEventBasePayload } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import type { LiveCardLayoutItem } from "@/lib/board/live-card-reorder"
import { createEffect, createSignal } from "solid-js"
import { useBoardLayoutDraft } from "./use-board-layout-draft"
import { isSortableData } from "@/lib/board"
import { getDropPosition } from "@/lib/board/drop-target"
import { createLiveCardHitTest } from "@/lib/board/live-card-reorder"

interface UseWrappedSortableOptions {
  cardIds: string[]
  editable: boolean
  failure: () => string
  onMoveCard: (cardId: string, beforeId: string | null) => Promise<unknown>
}
function snapshotLayout(list: HTMLOListElement): LiveCardLayoutItem[] {
  const listRect = list.getBoundingClientRect()
  return Array.from(list.querySelectorAll<HTMLElement>("[data-board-item-id]"))
    .flatMap((item) => {
      const id = item.dataset.boardItemId
      if (!id)
        return []
      const rect = item.getBoundingClientRect()
      return [{
        id,
        top: rect.top - listRect.top,
        right: rect.right - listRect.left,
        bottom: rect.bottom - listRect.top,
        left: rect.left - listRect.left,
      }]
    })
}
export function useWrappedSortable(options: UseWrappedSortableOptions) {
  const order = useBoardLayoutDraft(() => options.cardIds, () => options.editable, () => options.failure())
  const [draggingId, setDraggingId] = createSignal<string>()
  let drag: (LayoutMove<string> & { hit: ReturnType<typeof createLiveCardHitTest> }) | undefined
  createEffect(order.source, (source) => {
    if (drag && drag.source !== source) {
      drag = undefined
      setDraggingId(undefined)
    }
  })
  const listRef = { current: null as HTMLOListElement | null }
  const onDragStart = (event: ElementEventBasePayload) => {
    const list = listRef.current
    if (!list || !isSortableData(event.source.data, "card")) return
    const move = order.beginMove(event.source.data, id => id, options.onMoveCard)
    if (!move) return
    setDraggingId(event.source.data.id)
    drag = { ...move, hit: createLiveCardHitTest(snapshotLayout(list), event.source.data.id) }
  }
  const onDrag = (event: ElementEventBasePayload) => {
    if (!drag) return
    const pointer = getDropPosition(event, listRef.current)
    drag.preview(pointer && drag.hit(pointer))
  }
  const onDrop = (event: ElementEventBasePayload) => {
    const session = drag
    drag = undefined
    setDraggingId(undefined)
    session?.drop(!!getDropPosition(event, listRef.current))
  }
  return {
    listRef,
    onDrag,
    onDragStart,
    onDrop,
    get error() {
      return order.error
    },
    get draggingId() {
      return draggingId()
    },
    get orderedCardIds() {
      return order.items()
    },
  }
}
