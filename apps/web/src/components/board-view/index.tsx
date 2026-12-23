import type { ParentProps } from "solid-js"
import type { BoardTransitionTimeline } from "./scatter-card-layer"
import type { Board, BoardLayer } from "@/lib/board"
import { dropTargetForElements } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import { SquircleBox } from "@newsnext/ui/components/squircle"
import { useNavigate } from "@tanstack/solid-router"
import { createEffect, createMemo, createSignal, For, lazy, Loading, untrack } from "solid-js"
import { NowLayer } from "@/components/now-layer/index"
import { useBoardScrollRestoration } from "@/hooks/use-board-scroll-restoration"
import { isSortableData } from "@/lib/board"
import { moveLiveCard as storeMoveLiveCard } from "@/store/board"
import { shortcutSettings as storeShortcutSettings } from "@/store/settings"
import { createLayerShortcutHandlers } from "./layer-shortcut"
import { createBoardTransitionTimeline, ScatterCardLayer } from "./scatter-card-layer"

const NextLayer = lazy(() => import("@/components/next-layer/index"), { export: "NextLayer" })

const BOARD_CONTENT_INSET_CLASS_NAME = "px-(--inset-shell) pb-18 xs:px-(--inset-page)"
const BOARD_CONTENT_WIDTH_CLASS_NAME = "mx-auto w-full max-w-[104.5rem]"
function isTextInput(target: EventTarget | null): boolean {
  if (target instanceof HTMLInputElement)
    return !["button", "submit", "reset"].includes(target.type)
  return target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement
    || (target instanceof HTMLElement && target.isContentEditable)
}
function BoardContent(props: ParentProps) {
  return (
    <div class={BOARD_CONTENT_INSET_CLASS_NAME}>
      <div class={BOARD_CONTENT_WIDTH_CLASS_NAME}>{props.children}</div>
    </div>
  )
}
interface RenderedView {
  boardId: string
  layer: BoardLayer
  revision: number
}
interface BoardTransition {
  active: RenderedView
  outgoing: RenderedView | null
  ready: boolean
  loadedViewKey: string | null
  enteredViewKey: string | null
  timeline: BoardTransitionTimeline
}
const keyForView = (view: RenderedView) => `${view.boardId}:${view.layer}:${view.revision}`
export function BoardView(props: {
  board: Board
  layer: BoardLayer
}) {
  const shortcuts = storeShortcutSettings
  const moveLiveCard = storeMoveLiveCard
  const navigate = useNavigate()
  const isNextLayer = createMemo(() => props.layer === "next")
  // Select both views in the same computation. Relaying departure through an
  // effect first disposes the old keyed tree, then mounts it again for exit.
  const [transition, setTransition] = createSignal<BoardTransition>((previous) => {
    const boardId = props.board.id
    const layer = props.layer
    if (previous?.active.boardId === boardId && previous.active.layer === layer)
      return previous
    const outgoing = previous?.ready ? previous.active : previous?.outgoing ?? null
    return {
      active: { boardId, layer, revision: (previous?.active.revision ?? -1) + 1 },
      outgoing,
      ready: false,
      loadedViewKey: null,
      enteredViewKey: null,
      // An interrupted, not-ready arrival leaves the existing departure running.
      timeline: outgoing && outgoing === previous?.outgoing
        ? previous.timeline
        : createBoardTransitionTimeline(layer === "now", previous?.timeline),
    }
  })
  const renderedView = createMemo(() => transition().active)
  const outgoingView = createMemo(() => transition().outgoing)
  const enteredViewKey = createMemo(() => transition().enteredViewKey)
  const loadedViewKey = createMemo(() => transition().loadedViewKey)
  const timeline = createMemo(() => transition().timeline)
  const [isSearchTransferOver, setIsSearchTransferOver] = createSignal(false)
  const boardDropTargetRef = { current: null as HTMLDivElement | null }
  const renderedViewKey = createMemo(() => keyForView(renderedView()))
  const contentReady = createMemo(() => renderedView().layer === "now" || loadedViewKey() === renderedViewKey())
  const viewReady = useBoardScrollRestoration({
    get boardId() {
      return renderedView().boardId
    },
    get layer() {
      return renderedView().layer
    },
    get viewKey() {
      return renderedViewKey()
    },
    get contentReady() {
      return contentReady()
    },
    onReady(key) {
      setTransition(previous => keyForView(previous.active) === key && !previous.ready ? { ...previous, ready: true } : previous)
    },
  })
  const moveSearchLiveCard = async (cardId: string) => {
    try {
      await moveLiveCard({
        boardId: props.board.id,
        cardId,
      })
    } catch (error) {
      console.error("Failed to move dropped LiveCard", error)
    }
  }
  createEffect(() => [props.board.id, props.board.nowLayer.liveCards.map(card => card.cardId)] as const, ([_id, currentCardIds]) => {
    const dropTarget = boardDropTargetRef.current
    if (!dropTarget)
      return
    const cardIds = new Set(currentCardIds)
    return dropTargetForElements({
      element: dropTarget,
      canDrop: event => isSortableData(event.source.data)
        && !cardIds.has(event.source.data.id),
      getDropEffect: () => "move",
      onDragEnter: () => setIsSearchTransferOver(true),
      onDragLeave: () => setIsSearchTransferOver(false),
      onDrop: (event) => {
        setIsSearchTransferOver(false)
        if (!isSortableData(event.source.data))
          return
        void moveSearchLiveCard(event.source.data.id)
      },
    })
  })
  const handleContentReady = () => {
    setTransition(previous => ({ ...previous, loadedViewKey: untrack(renderedViewKey) }))
  }
  const handleEnterComplete = () => {
    setTransition(previous => ({ ...previous, enteredViewKey: untrack(renderedViewKey) }))
  }
  const handleToggleLayer = () => {
    const nextLayer = isNextLayer() ? "now" : "next"
    void navigate({
      to: "/board/$boardId",
      params: { boardId: props.board.id },
      search: { layer: nextLayer },
      replace: true,
    })
  }
  createEffect(() => [shortcuts().toggleNextLayer] as const, ([currentToggleNextLayer]) => {
    if (currentToggleNextLayer === null)
      return
    const handlers = createLayerShortcutHandlers(currentToggleNextLayer, () => handleToggleLayer(), (event, ignoreInputs) => Boolean(document.querySelector("[data-shortcut-recording]"))
      || (ignoreInputs && (isTextInput(document.activeElement) || event.composedPath().some(isTextInput))))
    // TanStack matches the configured chord; capture gives layer navigation priority over local controls and portals.
    window.addEventListener("keydown", handlers.keydown, true)
    window.addEventListener("keyup", handlers.keyup, true)
    window.addEventListener("blur", handlers.reset)
    return () => {
      window.removeEventListener("keydown", handlers.keydown, true)
      window.removeEventListener("keyup", handlers.keyup, true)
      window.removeEventListener("blur", handlers.reset)
    }
  })
  const views = createMemo(() => outgoingView() ? [outgoingView()!, renderedView()] : [renderedView()])
  return (
    <div
      ref={(element) => {
        boardDropTargetRef.current = element
      }}
      class="relative flex min-h-0 w-full grow flex-col"
    >
      {isSearchTransferOver() && (<SquircleBox aria-hidden="true" radius="island" class="pointer-events-none absolute inset-4 z-40 border-2 border-dashed border-theme-400 bg-theme-400/10" />)}
      <For each={views()} keyed={keyForView}>
        {view => (
          <ScatterCardLayer
            state={keyForView(view()) === renderedViewKey() ? "active" : "outgoing"}
            ready={viewReady()}
            timeline={timeline()}
            onEnterComplete={() => {
              if (untrack(() => keyForView(view()) === renderedViewKey()))
                handleEnterComplete()
            }}
            onExitComplete={() => setTransition(previous => previous.outgoing && keyForView(previous.outgoing) === keyForView(view()) ? { ...previous, outgoing: null } : previous)}
            itemSelector={view().layer === "next" ? "[data-widget-transition]" : "[data-live-card-transition]"}
            class="relative z-0"
          >
            <BoardContent>
              {view().layer === "next"
                ? (
                    <Loading fallback={null}>
                      <NextLayer
                        boardId={view().boardId}
                        onReady={() => {
                          if (untrack(() => keyForView(view()) === renderedViewKey()))
                            handleContentReady()
                        }}
                        viewReady={keyForView(view()) === renderedViewKey() && viewReady()}
                      />
                    </Loading>
                  )
                : <NowLayer boardId={view().boardId} active={keyForView(view()) === renderedViewKey()} viewReady={keyForView(view()) === renderedViewKey() && enteredViewKey() === renderedViewKey()} />}
            </BoardContent>
          </ScatterCardLayer>
        )}
      </For>
    </div>
  )
}
