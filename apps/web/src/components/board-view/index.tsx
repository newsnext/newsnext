import type { PropsWithChildren } from "react"
import type { BoardTransitionTimeline } from "./scatter-card-layer"
import type { Board, BoardLayer } from "@/lib/board"
import { dropTargetForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter"
import { SquircleBox } from "@newsnext/ui/components/squircle"
import { useNavigate } from "@tanstack/react-router"
import { useAtomValue, useSetAtom } from "jotai"
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react"
import { NextLayer } from "@/components/nextlayer"
import { NowLayer } from "@/components/nowlayer"
import { useBoardScrollRestoration } from "@/hooks/use-board-scroll-restoration"
import { useDesktopReady } from "@/hooks/use-desktop-ready"
import { isSortableData } from "@/lib/board"
import { moveLiveCardAtom } from "@/store/board"
import { shortcutSettingsAtom } from "@/store/settings"
import { createLayerShortcutHandlers } from "./layer-shortcut"
import { ScatterCardLayer } from "./scatter-card-layer"

const BOARD_CONTENT_INSET_CLASS_NAME = "px-2 pb-6 xs:px-6"
const BOARD_CONTENT_WIDTH_CLASS_NAME = "mx-auto w-full max-w-[104.5rem]"

function isTextInput(target: EventTarget | null): boolean {
  if (target instanceof HTMLInputElement) return !["button", "submit", "reset"].includes(target.type)
  return target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement
    || (target instanceof HTMLElement && target.isContentEditable)
}

function BoardContent({ children }: PropsWithChildren) {
  return (
    <div className={BOARD_CONTENT_INSET_CLASS_NAME}>
      <div className={BOARD_CONTENT_WIDTH_CLASS_NAME}>{children}</div>
    </div>
  )
}

interface RenderedView {
  boardId: string
  layer: BoardLayer
  revision: number
}

export function BoardView({ board, layer }: { board: Board, layer: BoardLayer }) {
  const shortcuts = useAtomValue(shortcutSettingsAtom)
  const moveLiveCard = useSetAtom(moveLiveCardAtom)
  const navigate = useNavigate()
  const isNextLayer = layer === "next"
  const [renderedView, setRenderedView] = useState<RenderedView>({ boardId: board.id, layer, revision: 0 })
  const [outgoingView, setOutgoingView] = useState<RenderedView | null>(null)
  const [isSearchTransferOver, setIsSearchTransferOver] = useState(false)
  const boardDropTargetRef = useRef<HTMLDivElement>(null)
  const transitionTimelineRef = useRef<BoardTransitionTimeline>({ startTime: null, entranceDelay: 0 })
  const [loadedViewKey, setLoadedViewKey] = useState<string | null>(null)
  const [enteredViewKey, setEnteredViewKey] = useState<string | null>(null)
  const renderedViewKey = `${renderedView.boardId}:${renderedView.layer}:${renderedView.revision}`
  const contentReady = renderedView.layer === "now" || loadedViewKey === renderedViewKey
  const viewReady = useBoardScrollRestoration({
    boardId: renderedView.boardId,
    layer: renderedView.layer,
    viewKey: renderedViewKey,
    contentReady,
  })
  useDesktopReady(viewReady && enteredViewKey === renderedViewKey)

  if (renderedView.boardId !== board.id || renderedView.layer !== layer) {
    if (viewReady) setOutgoingView(renderedView)
    setRenderedView({ boardId: board.id, layer, revision: renderedView.revision + 1 })
    setLoadedViewKey(null)
    setEnteredViewKey(null)
  }

  useLayoutEffect(() => {
    transitionTimelineRef.current.startTime = null
    if (!outgoingView) transitionTimelineRef.current.entranceDelay = 0
  }, [outgoingView, renderedViewKey])

  const moveSearchLiveCard = useEffectEvent(async (cardId: string) => {
    try {
      await moveLiveCard({
        boardId: board.id,
        cardId,
      })
    } catch (error) {
      console.error("Failed to move dropped LiveCard", error)
    }
  })

  useEffect(() => {
    const dropTarget = boardDropTargetRef.current
    if (!dropTarget) return

    return dropTargetForElements({
      element: dropTarget,
      canDrop: ({ source }) => isSortableData(source.data)
        && !board.nowLayer.liveCards.some(card => card.cardId === source.data.id),
      getDropEffect: () => "move",
      onDragEnter: () => setIsSearchTransferOver(true),
      onDragLeave: () => setIsSearchTransferOver(false),
      onDrop: ({ source }) => {
        setIsSearchTransferOver(false)
        if (!isSortableData(source.data)) return
        void moveSearchLiveCard(source.data.id)
      },
    })
  }, [board.id, board.nowLayer.liveCards])

  const handleContentReady = useCallback(() => {
    setLoadedViewKey(renderedViewKey)
  }, [renderedViewKey])

  const handleEnterComplete = useCallback(() => {
    setEnteredViewKey(renderedViewKey)
  }, [renderedViewKey])

  const handleToggleLayer = useEffectEvent(() => {
    const nextLayer = isNextLayer ? "now" : "next"
    void navigate({
      to: "/board/$boardId",
      params: { boardId: board.id },
      search: { layer: nextLayer },
      replace: true,
    })
  })

  useLayoutEffect(() => {
    if (shortcuts.toggleNextLayer === null) return
    const handlers = createLayerShortcutHandlers(
      shortcuts.toggleNextLayer,
      () => handleToggleLayer(),
      (event, ignoreInputs) => Boolean(document.querySelector("[data-shortcut-recording]"))
        || (ignoreInputs && (isTextInput(document.activeElement) || event.composedPath().some(isTextInput))),
    )
    // TanStack matches the configured chord; capture gives layer navigation priority over local controls and portals.
    window.addEventListener("keydown", handlers.keydown, true)
    window.addEventListener("keyup", handlers.keyup, true)
    window.addEventListener("blur", handlers.reset)
    return () => {
      window.removeEventListener("keydown", handlers.keydown, true)
      window.removeEventListener("keyup", handlers.keyup, true)
      window.removeEventListener("blur", handlers.reset)
    }
  }, [shortcuts.toggleNextLayer])

  const views = outgoingView ? [outgoingView, renderedView] : [renderedView]

  return (
    <div ref={boardDropTargetRef} className="relative flex min-h-0 w-full grow flex-col">
      {isSearchTransferOver && (
        <SquircleBox
          aria-hidden
          radius="4xl"
          className="pointer-events-none absolute inset-4 z-40 border-2 border-dashed border-theme-400 bg-theme-400/10"
        />
      )}
      {views.map((view) => {
        const key = `${view.boardId}:${view.layer}:${view.revision}`
        const outgoing = view !== renderedView
        // Clear only the matching departed view; a stale exit must not remove a newer outgoing view.
        return (
          <ScatterCardLayer
            key={key}
            state={outgoing ? "outgoing" : "active"}
            ready={viewReady}
            transitionTimelineRef={transitionTimelineRef}
            onEnterComplete={handleEnterComplete}
            onExitComplete={() => setOutgoingView(current => current === view ? null : current)}
            itemSelector={view.layer === "next"
              ? "[data-widget-transition]"
              : "[data-live-card-transition]"}
            className="relative z-0"
          >
            <BoardContent>
              {view.layer === "next"
                ? (
                    <NextLayer
                      boardId={view.boardId}
                      onReady={outgoing ? undefined : handleContentReady}
                      viewReady={!outgoing && viewReady}
                    />
                  )
                : <NowLayer boardId={view.boardId} viewReady={!outgoing && enteredViewKey === key} />}
            </BoardContent>
          </ScatterCardLayer>
        )
      })}
    </div>
  )
}
