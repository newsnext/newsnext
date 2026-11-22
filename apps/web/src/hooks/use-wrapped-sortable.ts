import type { ElementEventBasePayload } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import type { LiveCardLayoutItem } from "@/lib/board/live-card-reorder"
import { createMemo, createSignal } from "solid-js"
import { isSortableData } from "@/lib/board"
import { isDropWithin } from "@/lib/board/drop-target"
import { getLiveCardReorderDestinationIndex, reorderLiveCard } from "@/lib/board/live-card-reorder"

interface UseWrappedSortableOptions {
  cardIds: string[]
  onMoveCard: (cardId: string, beforeId: string | null) => Promise<void>
}
interface WrappedSortableResult {
  listRef: {
    current: HTMLOListElement | null
  }
  onDrag: (args: ElementEventBasePayload) => void
  onDragStart: () => void
  onDrop: (args: ElementEventBasePayload) => void
  orderedCardIds: string[]
}
function snapshotLayout(list: HTMLOListElement): LiveCardLayoutItem[] {
  const listRect = list.getBoundingClientRect()
  return Array.from(list.querySelectorAll<HTMLElement>("[data-live-card-id]"))
    .flatMap((item) => {
      const id = item.dataset.liveCardId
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
export function useWrappedSortable(options: UseWrappedSortableOptions): WrappedSortableResult {
  const savedOrder = createMemo(() => [...options.cardIds])
  const [draft, setDraft] = createSignal<{ source: string[], ids: string[] } | null>(null)
  const order = () => draft()?.source === savedOrder() ? draft()!.ids : savedOrder()
  let drag: { source: string[], initial: string[], layout: LiveCardLayoutItem[], destination: number | null } | undefined
  const listRef = { current: null as HTMLOListElement | null }
  const onDragStart = () => {
    const list = listRef.current
    if (!list) return
    // A preview's geometry belongs to the Board order visible at drag start.
    drag = { source: savedOrder(), initial: order(), layout: snapshotLayout(list), destination: null }
  }
  const onDrag = (event: ElementEventBasePayload) => {
    const list = listRef.current
    if (!drag || drag.source !== savedOrder() || !list || !isSortableData(event.source.data))
      return
    const initialCardIds = drag.initial
    if (!isDropWithin({ location: event.location }, list)) {
      drag.destination = null
      setDraft(null)
      return
    }
    const listRect = list.getBoundingClientRect()
    if (!initialCardIds.includes(event.source.data.id))
      return
    const destinationIndex = getLiveCardReorderDestinationIndex({
      items: drag.layout,
      feedId: event.source.data.id,
      pointer: {
        x: event.location.current.input.clientX - listRect.left,
        y: event.location.current.input.clientY - listRect.top,
      },
    })
    if (drag.destination === destinationIndex)
      return
    drag.destination = destinationIndex
    const preview = reorderLiveCard(initialCardIds, event.source.data.id, destinationIndex)
    setDraft({ source: drag.source, ids: preview })
  }
  const onDrop = (event: ElementEventBasePayload) => {
    const list = listRef.current
    const session = drag
    drag = undefined
    if (!session || session.source !== savedOrder() || session.destination === null || !isSortableData(event.source.data) || !isDropWithin(event, list)) {
      setDraft(null)
      return
    }
    const destinationIndex = session.destination
    const initialCardIds = session.initial
    const feedIndex = initialCardIds.indexOf(event.source.data.id)
    if (feedIndex === -1 || destinationIndex === feedIndex) {
      setDraft(null)
      return
    }
    const finalCardIds = reorderLiveCard(initialCardIds, event.source.data.id, destinationIndex)
    const change = { source: session.source, ids: finalCardIds }
    setDraft(change)
    const beforeId = finalCardIds[destinationIndex + 1] ?? null
    void options.onMoveCard(event.source.data.id, beforeId).finally(() => {
      setDraft(current => current === change ? null : current)
    })
  }
  return {
    listRef,
    onDrag,
    onDragStart,
    onDrop,
    get orderedCardIds() {
      return order()
    },
  }
}
