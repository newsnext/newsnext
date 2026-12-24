import type { BoardTransitionTimeline } from "./scatter-card-layer"
import type { BoardVisit } from "@/hooks/use-board-scroll-restoration"
import { dropTargetForElements } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter"
import { SquircleBox } from "@newsnext/ui/components/squircle"
import { useNavigate } from "@tanstack/solid-router"
import { createEffect, createMemo, createSignal, For, lazy, Loading, onSettled } from "solid-js"
import { NowLayer } from "@/components/now-layer/index"
import { useBoardScrollRestoration } from "@/hooks/use-board-scroll-restoration"
import { isSortableData } from "@/lib/board"
import { moveBoardItem } from "@/store/board-item"
import { shortcutSettings } from "@/store/settings"
import { createLayerShortcutHandlers } from "./layer-shortcut"
import { createBoardTransitionTimeline, ScatterCardLayer } from "./scatter-card-layer"

const NextLayer = lazy(() => import("@/components/next-layer/index"), { export: "NextLayer" })

function isTextInput(target: EventTarget | null): boolean {
  if (target instanceof HTMLInputElement)
    return !["button", "submit", "reset"].includes(target.type)
  return target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement
    || (target instanceof HTMLElement && target.isContentEditable)
}
interface BoardTransition {
  active: BoardVisit
  outgoing: BoardVisit | null
  phase: "mounting" | "laid-out" | "restored" | "entered"
  timeline: BoardTransitionTimeline
}
const isRestored = (phase: BoardTransition["phase"]) => phase === "restored" || phase === "entered"
export function BoardView(props: BoardVisit) {
  const navigate = useNavigate()
  // Select both views in the same computation. Relaying departure through an
  // effect first disposes the old keyed tree, then mounts it again for exit.
  const [transition, setTransition] = createSignal<BoardTransition>((previous) => {
    const boardId = props.boardId
    const layer = props.layer
    if (previous?.active.boardId === boardId && previous.active.layer === layer)
      return previous
    const outgoing = previous && isRestored(previous.phase) ? previous.active : previous?.outgoing ?? null
    return {
      active: { boardId, layer },
      outgoing,
      phase: "mounting",
      // An interrupted, not-ready arrival leaves the existing departure running.
      timeline: outgoing && outgoing === previous?.outgoing
        ? previous.timeline
        : createBoardTransitionTimeline(layer === "now", previous?.timeline),
    }
  })
  const renderedView = createMemo(() => transition().active)
  const outgoingView = createMemo(() => transition().outgoing)
  const timeline = createMemo(() => transition().timeline)
  const [isSearchTransferOver, setIsSearchTransferOver] = createSignal(false)
  let boardDropTarget!: HTMLDivElement
  function advance(visit: BoardVisit, from: BoardTransition["phase"], phase: BoardTransition["phase"]) {
    setTransition(previous => previous.active === visit && previous.phase === from ? { ...previous, phase } : previous)
  }
  const restored = createMemo(() => isRestored(transition().phase))
  useBoardScrollRestoration({
    get visit() {
      return renderedView()
    },
    get canRestore() {
      return transition().phase === "laid-out"
    },
    get restored() {
      return restored()
    },
    onReady(visit) {
      advance(visit, "laid-out", "restored")
    },
  })
  const transferTarget = (data: Record<string | symbol, unknown>) =>
    isSortableData(data, "card") && data.boardId !== props.boardId ? data : undefined
  onSettled(() => dropTargetForElements({
    element: boardDropTarget,
    canDrop: event => transferTarget(event.source.data) !== undefined,
    getDropEffect: () => "move",
    onDragEnter: () => setIsSearchTransferOver(true),
    onDragLeave: () => setIsSearchTransferOver(false),
    onDrop: ({ source }) => {
      setIsSearchTransferOver(false)
      const target = transferTarget(source.data)
      if (target)
        void moveBoardItem(target, props.boardId).catch(error => console.error("Failed to move dropped LiveCard", error))
    },
  }))
  const handleToggleLayer = () => {
    const nextLayer = props.layer === "next" ? "now" : "next"
    void navigate({
      to: "/board/$boardId",
      params: { boardId: props.boardId },
      search: { layer: nextLayer },
      replace: true,
    })
  }
  createEffect(() => shortcutSettings().toggleNextLayer, (chord) => {
    if (chord === null)
      return
    const handlers = createLayerShortcutHandlers(chord, handleToggleLayer, (event, ignoreInputs) => Boolean(document.querySelector("[data-shortcut-recording]"))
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
  // The same visit object survives the switch to outgoing. A revisit gets a new tree.
  const views = createMemo(() => {
    const outgoing = outgoingView()
    return outgoing ? [outgoing, renderedView()] : [renderedView()]
  })
  return (
    <div
      ref={boardDropTarget}
      data-board-id={renderedView().boardId}
      class="relative flex min-h-0 w-full grow flex-col"
    >
      {isSearchTransferOver() && (<SquircleBox aria-hidden="true" radius="island" class="pointer-events-none absolute inset-4 z-40 border-2 border-dashed border-theme-400 bg-theme-400/10" />)}
      <For each={views()}>
        {(visit) => {
          const Layout = visit.layer === "next" ? NextLayer : NowLayer
          const active = createMemo(() => visit === renderedView())
          return (
            <ScatterCardLayer
              state={active() ? "active" : "outgoing"}
              ready={restored()}
              timeline={timeline()}
              onEnterComplete={() => advance(visit, "restored", "entered")}
              onExitComplete={() => setTransition(previous => previous.outgoing === visit ? { ...previous, outgoing: null } : previous)}
              class="relative z-0"
            >
              <div class="px-(--inset-shell) pb-18 xs:px-(--inset-page)">
                <div class="mx-auto w-full max-w-[104.5rem]">
                  <Loading fallback={null}>
                    <Layout
                      boardId={visit.boardId}
                      active={active() && restored()}
                      entered={active() && transition().phase === "entered"}
                      onLayoutReady={() => advance(visit, "mounting", "laid-out")}
                    />
                  </Loading>
                </div>
              </div>
            </ScatterCardLayer>
          )
        }}
      </For>
    </div>
  )
}
