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
  compact: "gap-(--gap-compact)",
  standard: "gap-(--gap-standard)",
  comfortable: "gap-(--gap-comfortable)",
} as const

interface LiveCardContainerProps {
  viewportRef: { current: HTMLDivElement | null }
  viewReady: boolean
  cardIds: string[]
  liveCardsByCardId: Record<string, NowLayerLiveCard>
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
  const placedCardIds = createMemo(() => sortableOrder.orderedCardIds.filter(id => Object.hasOwn(props.liveCardsByCardId, id)))
  useSortableLayoutAnimation(sortableOrder.listRef, placedCardIds, () => props.viewReady)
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
    <DndContext dropTargetRef={sortableOrder.listRef} horizontalScrollRef={props.viewReady ? props.viewportRef : undefined} verticalScrollRef={props.viewReady ? scrollProgress.rootScrollContainerRef : undefined} scrollSpeed="fast" onDragStart={handleDragStart} onDrag={sortableOrder.onDrag} onDrop={handleDrop}>
      <ol
        ref={(node) => {
          sortableOrder.listRef.current = node
        }}
        class={cn("relative flex flex-wrap justify-center max-sm:w-max max-sm:flex-nowrap max-sm:gap-3 max-sm:px-[max(1.25rem,50vw-12.5rem)]", layoutGaps[layoutDensity()])}
      >
        <For each={placedCardIds()}>
          {(id) => {
            const card = () => props.liveCardsByCardId[id]!
            return <DraggableLiveCard boardId={card().boardId} descriptor={card().descriptor} resolvedMetadata={card().resolvedMetadata} dragging={draggingCardId() === id} liveCard={() => card().liveCard()} />
          }}
        </For>
      </ol>
    </DndContext>
  )
}
