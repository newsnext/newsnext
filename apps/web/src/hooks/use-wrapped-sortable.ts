import type { ElementEventBasePayload } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import type { LiveCardLayoutItem } from "@/lib/board/live-card-reorder"
import { createSignal } from "solid-js"
import { isSortableData } from "@/lib/board"
import { isDropWithin } from "@/lib/board/drop-target"
import { getLiveCardReorderDestinationIndex, reorderLiveCard } from "@/lib/board/live-card-reorder"

interface UseWrappedSortableOptions {
  cardIds: string[]
  onCardIdsChange: (cardIds: string[]) => void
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
  const [orderedCardIds, setOrderedCardIds] = createSignal(() => [...options.cardIds])
  const initialOrderedCardIdsRef = { current: [] as string[] }
  const dragLayoutRef = { current: null as (LiveCardLayoutItem[] | null) | null }
  const destinationIndexRef = { current: null as (number | null) | null }
  const listRef = { current: null as HTMLOListElement | null }
  const onDragStart = () => {
    initialOrderedCardIdsRef.current = orderedCardIds()
    // Snapshot layout once at drag start; live measurements during drag would shift as the preview reorders.
    const list = listRef.current
    dragLayoutRef.current = list ? snapshotLayout(list) : null
    destinationIndexRef.current = null
  }
  const onDrag = (event: ElementEventBasePayload) => {
    const list = listRef.current
    const dragLayout = dragLayoutRef.current
    if (!list || !dragLayout || !isSortableData(event.source.data))
      return
    const initialCardIds = initialOrderedCardIdsRef.current
    if (!isDropWithin({ location: event.location }, list)) {
      if (destinationIndexRef.current !== null) {
        destinationIndexRef.current = null
        setOrderedCardIds(initialCardIds)
      }
      return
    }
    const listRect = list.getBoundingClientRect()
    if (!initialCardIds.includes(event.source.data.id))
      return
    const destinationIndex = getLiveCardReorderDestinationIndex({
      items: dragLayout,
      feedId: event.source.data.id,
      pointer: {
        x: event.location.current.input.clientX - listRect.left,
        y: event.location.current.input.clientY - listRect.top,
      },
    })
    if (destinationIndexRef.current === destinationIndex)
      return
    destinationIndexRef.current = destinationIndex
    const preview = reorderLiveCard(initialCardIds, event.source.data.id, destinationIndex)
    setOrderedCardIds(preview)
  }
  const onDrop = (event: ElementEventBasePayload) => {
    const list = listRef.current
    dragLayoutRef.current = null
    const destinationIndex = destinationIndexRef.current
    destinationIndexRef.current = null
    const initialCardIds = initialOrderedCardIdsRef.current
    if (!isDropWithin({ location: event.location }, list) || destinationIndex === null || !isSortableData(event.source.data)) {
      setOrderedCardIds(initialCardIds)
      return
    }
    const feedIndex = initialCardIds.indexOf(event.source.data.id)
    if (feedIndex === -1 || destinationIndex === feedIndex)
      return
    const finalCardIds = reorderLiveCard(initialCardIds, event.source.data.id, destinationIndex)
    setOrderedCardIds(finalCardIds)
    options.onCardIdsChange(finalCardIds)
  }
  return {
    listRef,
    onDrag,
    onDragStart,
    onDrop,
    get orderedCardIds() {
      return orderedCardIds()
    },
  }
}
