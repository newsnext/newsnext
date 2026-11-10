import type { HeaderNotification } from "../notification"
import type { TitleIslandFeature } from "./feature"
import type { Board } from "@/lib/board"
import type { CardDropDestination } from "@/lib/board/card-drop-target"
import type { SortableTarget } from "@/lib/board/sortable-data"
import { autoScrollForElements } from "@atlaskit/pragmatic-drag-and-drop-auto-scroll/element"
import { dropTargetForElements, monitorForElements } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import { Button } from "@newsnext/ui/components/button"
import { PillGroupIndicator } from "@newsnext/ui/components/pill-group"
import { cn } from "@newsnext/ui/lib/utils"
import { createEffect, createMemo, createSignal, For, onSettled } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"
import { actions } from "@/lib/actions"
import { getCardDropDestination, getCardDropTargetData } from "@/lib/board/card-drop-target"
import { getSortableTarget } from "@/lib/board/sortable-data"
import { deleteLiveCard, moveLiveCard, boards as storeBoards } from "@/store/board"
import { BoardNavItem } from "../board-nav-item"
import { TITLE_ISLAND_FEATURE_PRIORITY } from "./feature"
import { TrashIcon } from "./trash-icon"

export const CARD_DRAG_MENU_WIDTH = 256
const DROP_TARGET_ROW_CLASS_NAME = "h-14 w-full justify-center rounded-full px-4 py-3 text-center text-base"

export function getCardDragMenuHeight(destinationCount: number): number {
  return destinationCount > 0 ? destinationCount * 60 + 93 : 72
}

function BoardDropTarget(props: {
  board: Pick<Board, "id" | "name">
  active: boolean
}) {
  const [element, setElement] = createSignal<HTMLButtonElement | null>(null)
  const i18n = useI18n()
  createEffect(() => [element(), props.board.id] as const, ([node, boardId]) => {
    if (!node)
      return
    return dropTargetForElements({
      element: node,
      canDrop: event => getSortableTarget(event.source.data) !== undefined,
      getData: () => getCardDropTargetData({ kind: "board", boardId }),
      getDropEffect: () => "move",
    })
  })
  return (
    <BoardNavItem
      ref={setElement}
      name={props.board.name}
      active={props.active}
      class={DROP_TARGET_ROW_CLASS_NAME}
      labelClass="max-w-full sm:max-w-full"
      data-selected={props.active ? "" : undefined}
      aria-label={i18n.t("releaseToMoveToBoard", { board: props.board.name })}
    />
  )
}

export function CardDragTargets(props: {
  boards: Pick<Board, "id" | "name">[]
  sourceBoardId: string | null
  destination?: CardDropDestination
}) {
  const i18n = useI18n()
  const [scroll, setScroll] = createSignal<HTMLDivElement | null>(null)
  const [trash, setTrash] = createSignal<HTMLButtonElement | null>(null)
  const destinationBoards = createMemo(() => props.boards.filter(board => board.id !== props.sourceBoardId))
  const isOverTrash = () => props.destination?.kind === "trash"
  const targetBoardId = () => props.destination?.kind === "board" ? props.destination.boardId : undefined
  createEffect(scroll, (element) => {
    if (!element)
      return
    return autoScrollForElements({
      element,
      canScroll: event => getSortableTarget(event.source.data) !== undefined,
      getAllowedAxis: () => "vertical",
    })
  })
  createEffect(trash, (element) => {
    if (!element)
      return
    return dropTargetForElements({
      element,
      canDrop: event => getSortableTarget(event.source.data) !== undefined,
      getData: () => getCardDropTargetData({ kind: "trash" }),
      getDropEffect: () => "move",
    })
  })
  return (
    <div class="flex size-full flex-col gap-2 p-2" onClick={event => event.stopPropagation()}>
      {destinationBoards().length > 0 && (
        <>
          <div ref={setScroll} class="min-h-0 flex-1 overflow-y-auto scrollbar-hidden">
            <div class="relative isolate flex w-full flex-col gap-1 p-1" role="group" aria-label={i18n.t("moveCardToBoard")}>
              {targetBoardId() && <PillGroupIndicator orientation="vertical" />}
              <For each={destinationBoards()} keyed={board => board.id}>
                {board => <BoardDropTarget board={board()} active={targetBoardId() === board().id} />}
              </For>
            </div>
          </div>
          <div aria-hidden="true" class="mx-4 h-px shrink-0 bg-foreground/10" />
        </>
      )}
      <Button
        ref={setTrash}
        type="button"
        variant="ghost"
        aria-label={isOverTrash() ? i18n.t("releaseToDelete") : i18n.t("dropToDelete")}
        class={cn(DROP_TARGET_ROW_CLASS_NAME, "relative shrink-0 px-12 text-red-600 dark:text-red-400", isOverTrash() && "bg-red-500/20 ring-2 ring-inset ring-red-500/60")}
      >
        <span aria-hidden="true" class="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2"><TrashIcon active={isOverTrash()} /></span>
        <span class="min-w-0 truncate">{isOverTrash() ? i18n.t("releaseToDelete") : i18n.t("delete")}</span>
      </Button>
    </div>
  )
}

export function useCardDragFeature(onNotify: (notification: HeaderNotification) => void) {
  const i18n = useI18n()
  const [drag, setDrag] = createSignal<{ target: SortableTarget, boardId: string | null } | null>(null)
  const [destination, setDestination] = createSignal<CardDropDestination | undefined>(undefined)
  const [viewport, setViewport] = createSignal({ width: window.innerWidth, height: window.innerHeight })
  onSettled(() => {
    const update = () => setViewport({ width: window.innerWidth, height: window.innerHeight })
    window.addEventListener("resize", update)
    return () => window.removeEventListener("resize", update)
  })
  async function drop(target: SortableTarget, destination: CardDropDestination) {
    try {
      if (destination.kind === "trash") {
        if (target.kind === "widget")
          await actions.liveWidget.delete({ liveWidgetId: target.liveWidgetId })
        else
          await deleteLiveCard(target.cardId)
      } else {
        if (target.kind === "widget")
          await actions.liveWidget.move({ liveWidgetId: target.liveWidgetId, boardId: destination.boardId })
        else
          await moveLiveCard({ cardId: target.cardId, boardId: destination.boardId })
        const board = storeBoards().find(board => board.id === destination.boardId)
        onNotify({ title: i18n.t("cardMovedToBoard", { board: board?.name ?? i18n.t("boards") }), tone: "default" })
      }
    } catch (error) {
      onNotify({
        title: destination.kind === "board" ? i18n.t("moveCardFailed") : i18n.t(target.kind === "widget" ? "removeLiveWidgetFailed" : "deleteLiveCardFailed"),
        description: error instanceof Error ? error.message : undefined,
        tone: "error",
      })
    }
  }
  onSettled(() => monitorForElements({
    canMonitor: event => getSortableTarget(event.source.data) !== undefined,
    onDragStart: (event) => {
      const target = getSortableTarget(event.source.data)
      if (!target)
        return
      const boardId = target.kind === "widget"
        ? target.boardId
        : storeBoards().find(board => board.nowLayer.liveCards.some(card => card.cardId === target.cardId))?.id ?? null
      setDrag({ target, boardId })
      setDestination(undefined)
    },
    onDropTargetChange: event => setDestination(getCardDropDestination(event)),
    onDrag: event => setDestination(getCardDropDestination(event)),
    onDrop: (event) => {
      const currentDrag = drag()
      const target = getCardDropDestination(event)
      setDrag(null)
      setDestination(undefined)
      if (currentDrag && target && (target.kind !== "board" || target.boardId !== currentDrag.boardId))
        void drop(currentDrag.target, target)
    },
  }))
  return createMemo<TitleIslandFeature | null>(() => {
    const currentDrag = drag()
    return currentDrag
      ? {
          blockOutsideInteraction: false,
          get content() {
            return <CardDragTargets boards={storeBoards()} sourceBoardId={currentDrag.boardId} destination={destination()} />
          },
          get height() {
            const count = storeBoards().filter(board => board.id !== currentDrag.boardId).length
            return Math.min(viewport().height - 58, getCardDragMenuHeight(count))
          },
          id: "card-drag",
          priority: TITLE_ISLAND_FEATURE_PRIORITY.interaction,
          get width() {
            return Math.min(CARD_DRAG_MENU_WIDTH, viewport().width - 32)
          },
        }
      : null
  })
}
