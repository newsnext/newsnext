import type { JSX } from "@solidjs/web"
import type { BoardFolderModel } from "@/components/board-folder"
import type { LiveCardPatch } from "@/lib/feed"
import type { ResolvedRadarSuggestion } from "@/lib/radar"
import type { LiveCardViewModel } from "@/types/feed"
import { Button } from "@newsnext/ui/components/button"
import { DynamicIslandBackdrop } from "@newsnext/ui/components/dynamic-island"
import { PhArrowCircleLeft } from "@newsnext/ui/components/icons"
import { cn } from "@newsnext/ui/lib/utils"
import { dynamic } from "@solidjs/web"
import { createMemo, createSignal, For, onCleanup, onSettled } from "solid-js"
import { BoardFolderStrip, folderStripWidth } from "@/components/board-folder"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useI18n } from "@/hooks/use-i18n"
import { mergeLiveCardPatch } from "@/lib/feed"
import { createRadarLiveCard, createRadarLiveCardInput } from "@/lib/radar"
import { animateRadarDeck } from "./radar-motion"
import "./radar-motion.css"

const RADAR_LIFT_THRESHOLD = 6
// A preview can overlap the initial press, so require a deliberate lift to drop.
const RADAR_DROP_THRESHOLD = 18
const RADAR_SWIPE_THRESHOLD = 90
const RADAR_SWIPE_VELOCITY_THRESHOLD = 500
const RADAR_DECK_NAV_BUTTON_CLASS_NAME = "border-0 text-xl opacity-50 enabled:hover:opacity-85 enabled:active:not-aria-[haspopup]:translate-y-0"
type RadarDragHandlers = Pick<JSX.HTMLAttributes<HTMLDivElement>, "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel" | "onLostPointerCapture">
interface RadarStackCardProps {
  index: number
  activeIndex: number
  count: number
  suggestionId: string
  liveCard: LiveCardViewModel
  dragOffset: number
  lift: number
  dragging: boolean
  Card: RadarDeckViewProps["Card"]
  onSelect: () => void
  dragHandlers: RadarDragHandlers
  onPatchChange: (patch: LiveCardPatch) => void
}
function RadarStackCard(props: RadarStackCardProps) {
  const Card = dynamic(() => props.Card)
  const distance = createMemo(() => {
    const offset = props.index - props.activeIndex
    if (offset > props.count / 2) return offset - props.count
    if (offset < -props.count / 2) return offset + props.count
    return offset
  })
  const depth = createMemo(() => Math.min(Math.abs(distance()), 2))
  const active = createMemo(() => distance() === 0)
  const verticalOffset = createMemo(() => active() ? `calc(${-props.lift * 29}% + ${props.lift} * var(--radar-clearance, 48px))` : `${depth() * 12}px`)
  const offset = createMemo(() => active() ? props.dragOffset : Math.sign(distance()) * (depth() === 1 ? 80 : 132))
  return (
    <div
      data-radar-card={props.suggestionId}
      data-radar-depth={depth()}
      data-radar-active={active() ? "" : undefined}
      hidden={Math.abs(distance()) > 2}
      aria-hidden={active() ? undefined : "true"}
      class="absolute inset-0 min-w-0 origin-center drop-shadow-xl drop-shadow-black/20 transition-[transform,opacity] duration-300 ease-out will-change-transform motion-reduce:transition-none"
      style={{
        "transform": `var(--radar-fold, translate3d(${offset()}px, ${verticalOffset()}, 0) rotate(${active() ? props.dragOffset / 30 : Math.sign(distance()) * (depth() === 1 ? 8 : 14)}deg) scale(${active() ? 1 - props.lift * 0.58 : 1 - depth() * 0.06}))`,
        "z-index": 10 - depth(),
        "transition-duration": active() && props.dragging ? "0ms" : undefined,
      }}
    >
      <div inert={!active()} class="h-full w-full" style={{ "touch-action": "pan-y" }} {...props.dragHandlers}>
        {/* Keep the opaque backing on each rotating face so the deck stays transparent mid-flip. */}
        <Card feed={props.liveCard} onPatchChange={props.onPatchChange} class="h-full w-full [&_[data-card-surface]]:bg-[color-mix(in_srgb,var(--color-theme-400)_45%,var(--background))]" />
      </div>
      {!active() && <button type="button" tabindex={-1} class="absolute inset-0 curve-shell outline-none" onClick={props.onSelect} />}
    </div>
  )
}
export interface RadarDeckCardProps {
  feed: LiveCardViewModel
  onPatchChange: (patch: LiveCardPatch) => void
  class?: string
}
export interface RadarDeckViewProps {
  onCreated: (arrival: Animation[]) => void
  suggestions: ResolvedRadarSuggestion[]
  boards: BoardFolderModel[]
  initialBoardId?: string
  onCreate: (input: ReturnType<typeof createRadarLiveCardInput> & { boardId: string }) => Promise<unknown>
  Card: (props: RadarDeckCardProps) => JSX.Element
}
export function RadarDeckView(props: RadarDeckViewProps) {
  const deckKey = createMemo(() => props.suggestions.map(suggestion => suggestion.id).join("\0"))
  return (<For each={[deckKey()]}>{() => <RadarDeckContent {...props} />}</For>)
}
function RadarDeckContent(props: RadarDeckViewProps) {
  const i18n = useI18n()
  // Keep the preview stable when the store publishes the newly inserted card.
  const [savingBoards, setSavingBoards] = createSignal<BoardFolderModel[]>()
  const destinations = createMemo(() => {
    const snapshot = savingBoards()
    if (snapshot) return snapshot
    const current = props.boards.find(board => board.id === props.initialBoardId)
    return current ? [current, ...props.boards.filter(board => board.id !== current.id)] : props.boards
  })
  const hasBoards = () => destinations().length > 0
  const [activeIndex, setActiveIndex] = createSignal(0)
  const [draftPatches, setDraftPatches] = createSignal<Record<string, LiveCardPatch>>({})
  const [dragOffset, setDragOffset] = createSignal(0)
  const [lift, setLift] = createSignal(0)
  const [overBoard, setOverBoard] = createSignal<string>()
  let strip: HTMLDivElement | undefined
  let destination: HTMLDivElement | undefined
  const [dragging, setDragging] = createSignal(false)
  const [isCreated, setIsCreated] = createSignal(false)
  const createAction = useAsyncAction(() => i18n.t("createLiveCardFailed"))
  let deck: HTMLElement | undefined
  onSettled(() => {
    if (!deck) return
    const entrance = animateRadarDeck(deck, "enter")
    void Promise.allSettled(entrance.map(animation => animation.finished))
    return () => {
      for (const animation of entrance) animation.cancel()
    }
  })
  let arrival: Animation[] = []
  let disposed = false
  onCleanup(() => {
    disposed = true
    for (const animation of arrival) animation.cancel()
  })
  let drag: { element: HTMLDivElement, pointerId: number, start: number, startY: number, centerX: number, vertical: boolean, ready: boolean, started: number, last: number } | undefined
  let scrollFrame = 0
  const releaseDrag = () => {
    cancelAnimationFrame(scrollFrame)
    const current = drag
    drag = undefined
    if (current?.element.hasPointerCapture(current.pointerId))
      current.element.releasePointerCapture(current.pointerId)
  }
  onCleanup(releaseDrag)
  const radarLiveCards = createMemo(() => {
    return props.suggestions.map(suggestion => ({
      suggestion,
      liveCard: createRadarLiveCard(suggestion, draftPatches()[suggestion.id]),
    }))
  })
  const activeSuggestion = createMemo(() => props.suggestions[activeIndex()])
  const activeLiveCard = createMemo(() => radarLiveCards()[activeIndex()]?.liveCard ?? null)
  const hasMultipleCards = createMemo(() => props.suggestions.length > 1)
  const selectCard = (index: number) => {
    if (index !== activeIndex()) deck?.removeAttribute("data-radar-opening")
    releaseDrag()
    setDragging(false)
    setDragOffset(0)
    setLift(0)
    setOverBoard(undefined)
    setActiveIndex(index)
  }
  const moveDeck = (direction: number) => selectCard((activeIndex() + direction + props.suggestions.length) % props.suggestions.length)
  const ownsDrag = (event: PointerEvent & { currentTarget: HTMLDivElement }) => drag?.pointerId === event.pointerId && drag.element === event.currentTarget
  const cancelDrag: JSX.EventHandler<HTMLDivElement, PointerEvent> = (event) => {
    if (ownsDrag(event))
      selectCard(activeIndex())
  }
  const boardAt = (x: number, y: number) => {
    if (!destination) return
    const bounds = destination.getBoundingClientRect()
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return
    for (const target of destination.querySelectorAll<HTMLElement>("[data-board-folder]")) {
      const rect = target.getBoundingClientRect()
      if (rect.width && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom)
        return target.dataset.boardFolder
    }
  }
  // Pointer capture keeps the gesture on the card, so scroll the Board strip at its edges.
  const scrollBoards = (x: number, y: number) => {
    cancelAnimationFrame(scrollFrame)
    if (!destination || destination.scrollWidth <= destination.clientWidth) return
    const bounds = destination.getBoundingClientRect()
    if (y < bounds.top || y > bounds.bottom) return
    const delta = x < bounds.left + 28 ? -6 : x > bounds.right - 28 ? 6 : 0
    if (!delta) return
    scrollFrame = requestAnimationFrame(() => {
      if (!destination || !drag?.vertical) return
      const before = destination.scrollLeft
      destination.scrollLeft += delta
      if (before === destination.scrollLeft) return
      setOverBoard(boardAt(x, y))
      scrollBoards(x, y)
    })
  }
  const handleCreate = async (boardId: string) => {
    const suggestion = activeSuggestion()
    if (isCreated() || !suggestion || !boardId) {
      return
    }
    setSavingBoards(destinations())
    const saved = await createAction.run(async () => {
      await props.onCreate({
        boardId,
        ...createRadarLiveCardInput(suggestion, draftPatches()[suggestion.id]),
      })
    })
    if (disposed || deck?.hasAttribute("data-radar-closing")) return
    if (!saved) {
      setSavingBoards(undefined)
      selectCard(activeIndex())
      return
    }
    setIsCreated(true)
    if (deck) {
      arrival = animateRadarDeck(deck, "created", boardId)
      void Promise.allSettled(arrival.map(animation => animation.finished))
    }
    props.onCreated(arrival)
  }
  const dragHandlers: RadarDragHandlers = {
    onPointerDown: (event) => {
      if (drag || deck?.hasAttribute("data-radar-closing") || createAction.isPending || isCreated() || event.button !== 0 || (event.target instanceof Element && event.target.closest("input,textarea,select,button,a,[role=button],[data-card-drag-excluded]")))
        return
      createAction.resetError()
      event.currentTarget.setPointerCapture(event.pointerId)
      const rect = event.currentTarget.getBoundingClientRect()
      // Wrapped Board names can make the strip taller. Measure once per gesture.
      if (strip) deck?.style.setProperty("--radar-clearance", `${Math.max(48, strip.offsetHeight - 46)}px`)
      drag = { element: event.currentTarget, pointerId: event.pointerId, start: event.clientX, startY: event.clientY, centerX: rect.left + rect.width / 2, vertical: false, ready: false, started: performance.now(), last: event.clientX }
      event.preventDefault()
      setDragging(true)
    },
    onPointerMove: (event) => {
      if (!ownsDrag(event)) return
      drag!.last = event.clientX
      const dx = event.clientX - drag!.start
      const dy = drag!.startY - event.clientY
      if (hasBoards() && dy > RADAR_LIFT_THRESHOLD && (dy > 22 || dy > Math.abs(dx))) drag!.vertical = true
      if (drag!.vertical) {
        // Crossing a taller label should not disarm an intentional lift.
        drag!.ready = dy > (drag!.ready ? RADAR_LIFT_THRESHOLD : RADAR_DROP_THRESHOLD)
        setOverBoard(drag!.ready ? boardAt(event.clientX, event.clientY) : undefined)
        if (drag!.ready) scrollBoards(event.clientX, event.clientY)
        else cancelAnimationFrame(scrollFrame)
        const progress = drag!.ready ? 1 : Math.max(0, dy / RADAR_DROP_THRESHOLD)
        setLift(progress)
        setDragOffset((event.clientX - drag!.centerX) * 0.85 * progress)
      } else if (hasMultipleCards()) {
        setDragOffset(dx)
      }
    },
    onPointerUp: (event) => {
      if (!ownsDrag(event)) return
      if (deck?.hasAttribute("data-radar-closing")) {
        releaseDrag()
        return
      }
      if (drag!.vertical) {
        const boardId = boardAt(event.clientX, event.clientY)
        if (boardId && drag!.ready && drag!.startY - event.clientY > RADAR_LIFT_THRESHOLD) {
          setOverBoard(boardId)
          releaseDrag()
          void handleCreate(boardId)
        } else {
          selectCard(activeIndex())
        }
        return
      }
      const offset = drag!.last - drag!.start
      const velocity = offset / Math.max(performance.now() - drag!.started, 1) * 1000
      const shouldMove = Math.abs(offset) > RADAR_SWIPE_THRESHOLD || (Math.abs(offset) > 8 && Math.abs(velocity) > RADAR_SWIPE_VELOCITY_THRESHOLD)
      moveDeck(shouldMove ? -Math.sign(offset) : 0)
    },
    onPointerCancel: cancelDrag,
    onLostPointerCapture: cancelDrag,
  }
  const handleDraftFeedChange = (suggestionId: string, patch: LiveCardPatch) => {
    setDraftPatches((prev) => {
      const nextPatch = mergeLiveCardPatch(prev[suggestionId], patch)
      const resolvedPatch = patch.params && Object.keys(patch.params).length === 0
        ? { ...nextPatch, params: {} }
        : nextPatch
      return {
        ...prev,
        [suggestionId]: resolvedPatch,
      }
    })
  }
  function Controls() {
    return (
      <div data-radar-controls class="relative z-20 mx-auto flex w-fit max-w-full items-center justify-center gap-2 rounded-full bg-background px-2 py-1 popup-surface">
        {hasMultipleCards() && (
          <div class="flex shrink-0 items-center gap-1">
            <Button variant="ghost" size="icon" onClick={() => moveDeck(-1)} aria-label={i18n.t("previousRadarSuggestion")} title={i18n.t("previousRadarSuggestion")} class={cn("size-auto gap-0 p-0 [&_svg:not([class*='size-'])]:size-[1.2em]", RADAR_DECK_NAV_BUTTON_CLASS_NAME)}>
              <PhArrowCircleLeft />
            </Button>
            <span class="min-w-8 text-center text-xs tabular-nums text-muted-foreground" aria-live="polite">
              {`${activeIndex() + 1}/${props.suggestions.length}`}
            </span>
            <Button variant="ghost" size="icon" onClick={() => moveDeck(1)} aria-label={i18n.t("nextRadarSuggestion")} title={i18n.t("nextRadarSuggestion")} class={cn("size-auto gap-0 p-0 [&_svg:not([class*='size-'])]:size-[1.2em]", RADAR_DECK_NAV_BUTTON_CLASS_NAME, "rotate-180")}>
              <PhArrowCircleLeft />
            </Button>
          </div>
        )}
        {hasBoards() && !createAction.error && (
          <span aria-live="polite" class={cn("px-2 py-1 text-center text-xs font-medium text-muted-foreground", hasMultipleCards() && "border-l border-foreground/15 pl-3")}>
            {i18n.t(overBoard() ? "radarReleaseToCreate" : "radarDragToCreate")}
          </span>
        )}
        {createAction.error && <span role="alert" class="rounded-full bg-background px-3 py-1 text-xs text-destructive">{createAction.error}</span>}
      </div>
    )
  }
  return (
    <>
      {activeLiveCard() && (
        <section ref={deck} data-radar-deck data-radar-opening data-radar-lifting={lift() > 0 ? "" : undefined} class="relative mx-auto min-w-0 w-full max-w-100 space-y-4" aria-label={i18n.t("radarSuggestions")} inert={createAction.isPending || isCreated()} aria-busy={createAction.isPending ? "true" : "false"}>
          <div data-radar-destinations class="relative z-20 h-14">
            <div
              ref={strip}
              data-radar-strip
              inert={hasBoards() && !lift()}
              class={cn("absolute -top-4 left-1/2 w-max -translate-x-1/2", destinations()[0]?.color)}
              style={{ width: hasBoards() ? `${folderStripWidth(destinations().length)}px` : undefined }}
            >
              {hasBoards() && <DynamicIslandBackdrop />}
              <BoardFolderStrip
                ref={destination}
                boards={destinations()}
                incoming={activeLiveCard()!.source.color}
                overBoardId={overBoard()}
                label={i18n.t("destinationBoard")}
              >
                {!hasBoards() && <span class="rounded-full bg-background px-4 py-2 text-sm">{i18n.t("noBoards")}</span>}
              </BoardFolderStrip>
            </div>
          </div>
          <div data-radar-stack class="flex min-w-0 justify-center">
            <div class="relative isolate min-w-0 w-full overflow-visible [&_[data-card-header]]:cursor-grab [&_[data-card-header]]:touch-none [&_[data-card-header]]:active:cursor-grabbing" style={{ height: "min(31.25rem, calc(100dvh - 8rem))" }}>
              <For each={radarLiveCards()} keyed={card => card.suggestion.id}>{(card, index) => <RadarStackCard index={index()} activeIndex={activeIndex()} count={props.suggestions.length} suggestionId={card().suggestion.id} liveCard={card().liveCard} Card={props.Card} dragOffset={dragOffset()} lift={lift()} dragging={dragging()} onSelect={() => selectCard(index())} dragHandlers={dragHandlers} onPatchChange={patch => handleDraftFeedChange(card().suggestion.id, patch)} />}</For>
            </div>
          </div>
          {(hasMultipleCards() || hasBoards() || createAction.error) && <Controls />}
        </section>
      )}
    </>
  )
}
