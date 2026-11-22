import type { ElementEventBasePayload } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import type { NowLayerLiveCard } from "@/hooks/use-now-layer-live-cards"
import { useScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo, createSignal, For } from "solid-js"
import { DndContext } from "@/hooks/use-dnd-context"
import { useSortableLayoutAnimation } from "@/hooks/use-sortable-layout-animation"
import { useWrappedSortable } from "@/hooks/use-wrapped-sortable"
import { isSortableData } from "@/lib/board"
import { layoutDensity } from "@/store/settings"
import { DraggableLiveCard } from "../live-card/draggable-live-card"

const layoutGaps = {
  compact: "gap-6",
  standard: "gap-10",
  comfortable: "gap-14",
} as const

interface LiveCardContainerProps {
  viewReady: boolean
  cardIds: string[]
  liveCardsByCardId: Record<string, NowLayerLiveCard>
  sortable?: boolean
  class?: string
  onMoveCard: (cardId: string, beforeId: string | null) => Promise<void>
}
export function LiveCardContainer(props: LiveCardContainerProps) {
  const scrollProgress = useScrollProgressContext()
  const [draggingCardId, setDraggingCardId] = createSignal<string | null>(null)
  const sortableOrder = useWrappedSortable({
    get cardIds() {
      return props.cardIds
    },
    get onMoveCard() {
      return props.onMoveCard
    },
  })
  const visibleLiveCards = createMemo(() => sortableOrder.orderedCardIds.flatMap((id) => {
    const liveCard = props.liveCardsByCardId[id]
    return liveCard ? [{ id, ...liveCard }] : []
  }))
  useSortableLayoutAnimation(sortableOrder.listRef, () => visibleLiveCards().map(card => card.id), () => props.viewReady)
  const handleDragStart = (args: ElementEventBasePayload) => {
    if (isSortableData(args.source.data)) {
      setDraggingCardId(args.source.data.id)
    }
    sortableOrder.onDragStart()
  }
  const handleDrop = (args: ElementEventBasePayload) => {
    sortableOrder.onDrop(args)
    setDraggingCardId(null)
  }
  return (
    <DndContext dropTargetRef={sortableOrder.listRef} verticalScrollRef={props.viewReady && (props.sortable ?? true) ? scrollProgress.rootScrollContainerRef : undefined} scrollSpeed="fast" onDragStart={handleDragStart} onDrag={sortableOrder.onDrag} onDrop={handleDrop}>
      <ol
        ref={(node) => {
          sortableOrder.listRef.current = node
        }}
        class={cn("relative flex flex-wrap justify-center", layoutGaps[layoutDensity()], props.class)}
      >
        <For each={visibleLiveCards()} keyed={value => value.id}>{liveCard => (<DraggableLiveCard boardId={liveCard().boardId} descriptor={liveCard().descriptor} resolvedMetadata={liveCard().resolvedMetadata} dragging={draggingCardId() === liveCard().id} liveCard={liveCard().liveCard} sortable={props.sortable ?? true} />)}</For>
      </ol>
    </DndContext>
  )
}
