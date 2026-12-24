import type { BoardLayoutProps, BoardViewport } from "@/components/board-view/layer-layout"
import type { useNowLayerLiveCards } from "@/hooks/use-now-layer-live-cards"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo, For, onSettled } from "solid-js"
import { BoardItem } from "@/components/board-view/board-item"
import { DndContext } from "@/hooks/use-dnd-context"
import { useSortableLayoutAnimation } from "@/hooks/use-sortable-layout-animation"
import { useWrappedSortable } from "@/hooks/use-wrapped-sortable"
import { useI18n } from "@/hooks/use-i18n"
import { layoutDensity } from "@/store/settings"
import { DraggableLiveCard } from "../live-card/draggable-live-card"

const layoutGaps = {
  compact: "gap-(--gap-compact)",
  standard: "gap-(--gap-standard)",
  comfortable: "gap-(--gap-comfortable)",
} as const

interface LiveCardContainerProps extends Pick<BoardLayoutProps, "active"> {
  viewport: BoardViewport
  cards: ReturnType<typeof useNowLayerLiveCards>
  onMoveCard: (cardId: string, beforeId: string | null) => Promise<unknown>
}
export function LiveCardContainer(props: LiveCardContainerProps) {
  onSettled(() => props.viewport.onLayoutReady())
  const i18n = useI18n()
  const sortableOrder = useWrappedSortable({
    get editable() {
      return props.viewport.editable
    },
    failure: () => i18n.t("moveCardFailed"),
    get cardIds() {
      return props.cards.cardIds
    },
    get onMoveCard() {
      return props.onMoveCard
    },
  })
  const placedCardIds = () => sortableOrder.orderedCardIds
  useSortableLayoutAnimation(sortableOrder.listRef, placedCardIds, () => props.viewport.editable)
  return (
    <>
      {sortableOrder.error && <p role="alert" class="mb-3 text-sm text-destructive">{sortableOrder.error}</p>}
      <DndContext
        kind="card"
        dropTargetRef={sortableOrder.listRef}
        verticalScrollRef={props.viewport.verticalScrollRef}
        horizontalScrollRef={props.viewport.editable && props.viewport.horizontal ? props.viewport : undefined}
        scrollSpeed="fast"
        onDragStart={sortableOrder.onDragStart}
        onDrag={sortableOrder.onDrag}
        onDrop={sortableOrder.onDrop}
      >
        <ol
          ref={(node) => {
            sortableOrder.listRef.current = node
          }}
          class={cn("relative flex flex-wrap justify-center max-sm:w-max max-sm:flex-nowrap max-sm:gap-3 max-sm:px-[max(1.25rem,50vw-12.5rem)]", layoutGaps[layoutDensity()])}
        >
          <For each={placedCardIds()}>
            {(id) => {
              const feed = createMemo(() => props.cards.feed(id))
              return (
                <BoardItem kind="card" id={id} dragging={sortableOrder.draggingId === id} class="relative">
                  {slot => <DraggableLiveCard feed={feed()} active={props.active} sortable={props.viewport.editable} visibilityRef={slot} />}
                </BoardItem>
              )
            }}
          </For>
        </ol>
      </DndContext>
    </>
  )
}
