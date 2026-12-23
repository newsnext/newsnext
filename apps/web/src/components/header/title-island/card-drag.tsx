import type { HeaderNotification } from "../notification"
import type { TitleIslandFeature } from "./feature"
import type { BoardFolderItem, BoardFolderModel } from "@/components/board-folder"
import type { Board, LiveWidget } from "@/lib/board"
import type { CardDropDestination } from "@/lib/board/card-drop-target"
import type { SortableTarget } from "@/lib/board/sortable-data"
import { autoScrollForElements } from "@atlaskit/pragmatic-drag-and-drop-auto-scroll/element"
import { dropTargetForElements, monitorForElements } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import { INSET_STEPS, SPACING } from "@newsnext/shared/theme"
import { Button } from "@newsnext/ui/components/button"
import { animateElement } from "@newsnext/ui/lib/animate"
import { cn } from "@newsnext/ui/lib/utils"
import { createEffect, createMemo, createSignal, For, onSettled } from "solid-js"
import { BoardFolder, folderCanvasHeight, FolderPreview, folderRowHeight, folderWidth, liveCardFolder } from "@/components/board-folder"
import { animateCardPlacement } from "@/components/card-shell/drag-preview"
import { PhTrash } from "@/components/icons/ph"
import { readWidgetAppearanceSnapshots } from "@/components/next-layer/catalog/widget-appearance"
import { useI18n } from "@/hooks/use-i18n"
import { actions } from "@/lib/actions"
import { getCardDropDestination, getCardDropTargetData } from "@/lib/board/card-drop-target"
import { getSortableTarget } from "@/lib/board/sortable-data"
import { deleteLiveCard, moveLiveCard, boards as storeBoards } from "@/store/board"
import { TITLE_ISLAND_FEATURE_PRIORITY } from "./feature"

const menuInset = INSET_STEPS.shell * SPACING
const trashWidth = 28 * SPACING

export function getCardDragMenuWidth(count: number) {
  // Up to four folders, with a separate full-height trash target.
  return count ? Math.min(count, 4) * (folderWidth + menuInset) + trashWidth + 2 * menuInset : 216
}

export function getCardDragMenuHeight(count: number, rowHeight = folderRowHeight) {
  return count ? rowHeight + 2 * menuInset : 72
}

function BoardDropTarget(props: {
  board: BoardFolderModel
  incoming: BoardFolderItem
  active: boolean
}) {
  const [element, setElement] = createSignal<HTMLDivElement | null>(null)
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
    <BoardFolder
      elementRef={setElement}
      board={props.board}
      incoming={props.incoming}
      over={props.active}
      label={i18n.t("releaseToMoveToBoard", { board: props.board.name })}
    />
  )
}

export function CardDragTargets(props: {
  boards: BoardFolderModel[]
  incoming: BoardFolderItem
  onRowHeight: (height: number) => void
  destination?: CardDropDestination
}) {
  const i18n = useI18n()
  const [scroll, setScroll] = createSignal<HTMLDivElement | null>(null)
  const [trash, setTrash] = createSignal<HTMLButtonElement | null>(null)
  const [row, setRow] = createSignal<HTMLDivElement | null>(null)
  createEffect(row, (element) => {
    if (!element) return
    const observer = new ResizeObserver(() => props.onRowHeight(element.offsetHeight))
    observer.observe(element)
    return () => observer.disconnect()
  })
  const hasBoards = () => props.boards.length > 0
  const isOverTrash = () => props.destination?.kind === "trash"
  const targetBoardId = () => props.destination?.kind === "board" ? props.destination.boardId : undefined
  createEffect(scroll, (element) => {
    if (!element)
      return
    return autoScrollForElements({
      element,
      canScroll: event => getSortableTarget(event.source.data) !== undefined,
    })
  })
  createEffect(trash, (element) => {
    if (!element)
      return
    // getInitialData creates one payload per drag, shared across re-entries.
    let lastDrag: object | undefined
    return dropTargetForElements({
      element,
      canDrop: event => getSortableTarget(event.source.data) !== undefined,
      getData: () => getCardDropTargetData({ kind: "trash" }),
      onDragEnter: ({ source }) => {
        if (lastDrag === source.data) return
        lastDrag = source.data
        const icon = element.querySelector("svg")
        if (icon) animateElement(icon, [
          { rotate: "0deg" },
          { rotate: "-6deg" },
          { rotate: "4deg" },
          { rotate: "0deg" },
        ], { duration: 240, easing: "ease-in-out" })
      },
      getDropEffect: () => "move",
    })
  })
  return (
    <div class="flex size-full gap-(--inset-shell) p-(--inset-shell)" onClick={event => event.stopPropagation()}>
      {hasBoards() && (
        <div ref={setScroll} class="min-w-0 flex-1 overflow-auto scrollbar-hidden">
          <div ref={setRow} class="flex w-max gap-(--inset-shell)" role="group" aria-label={i18n.t("moveCardToBoard")}>
            <For each={props.boards} keyed={board => board.id}>
              {board => <BoardDropTarget board={board()} incoming={props.incoming} active={targetBoardId() === board().id} />}
            </For>
          </div>
        </div>
      )}
      <Button
        ref={setTrash}
        type="button"
        variant="ghost"
        aria-label={isOverTrash() ? i18n.t("releaseToDelete") : i18n.t("dropToDelete")}
        data-card-trash
        style={hasBoards() ? { width: `${trashWidth}px` } : undefined}
        data-over={isOverTrash() ? "" : undefined}
        class={cn(
          "h-full border-0 transition-none",
          hasBoards() ? "red p-0" : "w-full gap-3 bg-red-500/10 px-2 data-over:bg-red-600",
          isOverTrash() ? "text-primary-foreground" : "text-red-700 dark:text-red-400",
        )}
      >
        {hasBoards()
          ? (
              <FolderPreview name={i18n.t("delete")}>
                <span class="relative grid place-items-center" style={{ height: `${folderCanvasHeight}px` }}>
                  <PhTrash class="size-7" />
                  {isOverTrash() && <span class="absolute inset-x-0 top-[60px] text-xs whitespace-normal text-balance">{i18n.t("releaseToDelete")}</span>}
                </span>
              </FolderPreview>
            )
          : (
              <>
                <PhTrash class="size-7" />
                <span>{isOverTrash() ? i18n.t("releaseToDelete") : i18n.t("delete")}</span>
              </>
            )}
      </Button>
    </div>
  )
}

export function useCardDragFeature(onNotify: (notification: HeaderNotification) => void) {
  const i18n = useI18n()
  const [drag, setDrag] = createSignal<{ target: SortableTarget, boardId: string | null, incoming: BoardFolderItem, folders: BoardFolderModel[] } | null>(null)
  const [destination, setDestination] = createSignal<CardDropDestination | undefined>(undefined)
  const [rowHeight, setRowHeight] = createSignal(folderRowHeight)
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
      } else if (target.kind === "widget") {
        await actions.liveWidget.move({ liveWidgetId: target.liveWidgetId, boardId: destination.boardId })
      } else {
        await moveLiveCard({ cardId: target.cardId, boardId: destination.boardId })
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
      // Freeze the order for this gesture, including the island's exit.
      const boards = storeBoards()
      setRowHeight(folderRowHeight)
      if (target.kind === "card") {
        const source = boards.find(board => board.nowLayer.liveCards.some(card => card.cardId === target.cardId))
        const incoming = source?.nowLayer.liveCards.find(card => card.cardId === target.cardId)?.source.color
        setDrag({ target, boardId: source?.id ?? null, incoming: incoming ?? "slate", folders: boards.filter(board => board.id !== source?.id).map(liveCardFolder) })
      } else {
        const appearances = readWidgetAppearanceSnapshots()
        const widgetThumbnail = (item: LiveWidget | undefined, boardColor: Board["color"] = "slate") => ({
          color: item?.patch?.metadata?.color ?? (item && appearances[item.widgetId]?.color) ?? boardColor,
          layout: item?.layout ?? { width: 2, height: 2 },
        })
        const source = boards.find(board => board.id === target.boardId)
        const widget = source?.nextLayer.liveWidgets.find(item => item.liveWidgetId === target.liveWidgetId)
        const incoming = widgetThumbnail(widget, source?.color)
        const folders = boards.filter(board => board.id !== target.boardId).map(({ id, name, color, nextLayer }) => ({
          id,
          name,
          color,
          total: nextLayer.liveWidgets.length,
          preview: nextLayer.liveWidgets.slice(0, 16).map(item => widgetThumbnail(item, color)),
        }))
        setDrag({ target, boardId: target.boardId, incoming, folders })
      }
      setDestination(undefined)
    },
    onDropTargetChange: event => setDestination(getCardDropDestination(event)),
    onDrag: event => setDestination(getCardDropDestination(event)),
    onDrop: (event) => {
      const currentDrag = drag()
      const target = getCardDropDestination(event)
      const close = () => {
        if (drag() !== currentDrag) return
        setDrag(null)
        setDestination(undefined)
      }
      if (!currentDrag || !target || (target.kind === "board" && target.boardId === currentDrag.boardId)) {
        close()
        return
      }
      const placement = target.kind === "board" && animateCardPlacement(event, target.boardId)
      if (placement) {
        setDestination(target)
        void placement.finished.then(close, close)
      } else {
        close()
      }
      void drop(currentDrag.target, target)
    },
  }))
  return createMemo<TitleIslandFeature | null>(() => {
    const currentDrag = drag()
    return currentDrag
      ? {
          get content() {
            return <CardDragTargets boards={currentDrag.folders} incoming={currentDrag.incoming} onRowHeight={setRowHeight} destination={destination()} />
          },
          get height() {
            return Math.min(viewport().height - 58, getCardDragMenuHeight(currentDrag.folders.length, rowHeight()))
          },
          priority: TITLE_ISLAND_FEATURE_PRIORITY.interaction,
          shapeOnly: true,
          get width() {
            return Math.min(getCardDragMenuWidth(currentDrag.folders.length), viewport().width - 32)
          },
        }
      : null
  })
}
