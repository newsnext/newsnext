import type { JSX } from "@solidjs/web"
import type { Board } from "@/lib/board"
import type { LiveCardPatch } from "@/lib/feed"
import type { ResolvedRadarSuggestion } from "@/lib/radar"
import type { LiveCardViewModel } from "@/types/feed"
import { Button } from "@newsnext/ui/components/button"
import { cn } from "@newsnext/ui/lib/utils"
import { dynamic } from "@solidjs/web"
import { createEffect, createMemo, createSignal, For, onCleanup } from "solid-js"
import { BoardSelect } from "@/components/common/board-select"
import { PhArrowCircleLeft, PhCircleDashed, PhPlusCircle } from "@/components/icons/ph"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useI18n } from "@/hooks/use-i18n"
import { mergeLiveCardPatch } from "@/lib/feed"
import { createRadarLiveCard, createRadarLiveCardInput } from "@/lib/radar"

const RADAR_SWIPE_THRESHOLD = 90
const RADAR_SWIPE_VELOCITY_THRESHOLD = 500
const RADAR_DECK_NAV_BUTTON_CLASS_NAME = "border-0 text-xl opacity-50 enabled:hover:opacity-85 enabled:active:not-aria-[haspopup]:translate-y-0"
interface RadarActionStyle extends JSX.CSSProperties {
  "--radar-action-card-bg": string
  "--radar-action-card-bg-hover": string
  "--radar-action-chip-text": string
}
type RadarDragHandlers = Pick<JSX.HTMLAttributes<HTMLDivElement>, "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel" | "onLostPointerCapture">
function getRadarActionStyle(color: LiveCardViewModel["source"]["color"]): RadarActionStyle {
  return {
    "--radar-action-card-bg": `color-mix(in oklab, var(--color-${color}-400) 40%, transparent)`,
    "--radar-action-card-bg-hover": `color-mix(in oklab, var(--color-${color}-400) 52%, transparent)`,
    "--radar-action-chip-text": `var(--color-${color}-400)`,
  }
}
interface RadarStackCardProps {
  index: number
  activeIndex: number
  count: number
  suggestionId: string
  liveCard: LiveCardViewModel
  dragOffset: number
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
  const offset = createMemo(() => active() ? props.dragOffset : Math.sign(distance()) * (depth() === 1 ? 80 : 132))
  return (
    <div
      data-radar-card={props.suggestionId}
      data-radar-active={active() ? "" : undefined}
      hidden={Math.abs(distance()) > 2}
      aria-hidden={active() ? undefined : "true"}
      class="absolute inset-0 min-w-0 origin-center transition-transform duration-300 ease-out will-change-transform motion-reduce:transition-none"
      style={{
        "transform": `translate3d(${offset()}px, ${depth() * 12}px, 0) rotate(${active() ? props.dragOffset / 30 : Math.sign(distance()) * (depth() === 1 ? 8 : 14)}deg) scale(${1 - depth() * 0.06})`,
        "z-index": 10 - depth(),
        "transition-duration": active() && props.dragging ? "0ms" : undefined,
      }}
    >
      <div inert={!active()} class="h-full w-full" style={{ "touch-action": "pan-y" }} {...props.dragHandlers}>
        <Card feed={props.liveCard} onPatchChange={props.onPatchChange} class="h-full w-full overflow-hidden rounded-3xl bg-background shadow-xl shadow-black/20" />
      </div>
      {!active() && <button type="button" tabindex={-1} class="absolute inset-0 rounded-3xl outline-none" onClick={props.onSelect} />}
    </div>
  )
}
export interface RadarDeckCardProps {
  feed: LiveCardViewModel
  onPatchChange: (patch: LiveCardPatch) => void
  class?: string
}
export interface RadarDeckViewProps {
  onCreated: (cardId: string, boardId: string, preview: HTMLElement | null) => Promise<void> | void
  suggestions: ResolvedRadarSuggestion[]
  boards: Pick<Board, "id" | "name">[]
  initialBoardId?: string
  onBoardChange?: (boardId: string) => void
  onCreate: (input: ReturnType<typeof createRadarLiveCardInput> & { boardId: string }) => Promise<{ cardId: string }>
  Card: (props: RadarDeckCardProps) => JSX.Element
}
export function RadarDeckView(props: RadarDeckViewProps) {
  const deckKey = createMemo(() => props.suggestions.map(suggestion => suggestion.id).join("\0"))
  return (<For each={[deckKey()]}>{() => <RadarDeckContent {...props} />}</For>)
}
function RadarDeckContent(props: RadarDeckViewProps) {
  const i18n = useI18n()
  const [targetBoardId, setTargetBoardId] = createSignal(() => props.initialBoardId)
  createEffect(() => [props.suggestions.length > 0 ? targetBoardId() : undefined, props.onBoardChange] as const, ([boardId, onBoardChange]) => {
    if (boardId)
      onBoardChange?.(boardId)
  })
  const [activeIndex, setActiveIndex] = createSignal(0)
  const [draftPatches, setDraftPatches] = createSignal<Record<string, LiveCardPatch>>({})
  const [dragOffset, setDragOffset] = createSignal(0)
  const [dragging, setDragging] = createSignal(false)
  const [isCreated, setIsCreated] = createSignal(false)
  const createAction = useAsyncAction(() => i18n.t("createLiveCardFailed"))
  const [deck, setDeck] = createSignal<HTMLDivElement | null>(null, { ownedWrite: true })
  let drag: { element: HTMLDivElement, pointerId: number, start: number, started: number, last: number } | undefined
  const releaseDrag = () => {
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
  const discoveryLabel = createMemo(() => activeSuggestion()?.kind === "rss" ? "RSS" : undefined)
  const activeLiveCard = createMemo(() => radarLiveCards()[activeIndex()]?.liveCard ?? null)
  const canDragDeck = createMemo(() => props.suggestions.length > 1)
  const selectCard = (index: number) => {
    releaseDrag()
    setDragging(false)
    setDragOffset(0)
    setActiveIndex(index)
  }
  const moveDeck = (direction: number) => selectCard((activeIndex() + direction + props.suggestions.length) % props.suggestions.length)
  const ownsDrag = (event: PointerEvent & { currentTarget: HTMLDivElement }) => drag?.pointerId === event.pointerId && drag.element === event.currentTarget
  const cancelDrag: JSX.EventHandler<HTMLDivElement, PointerEvent> = (event) => {
    if (ownsDrag(event))
      selectCard(activeIndex())
  }
  const dragHandlers: RadarDragHandlers = {
    onPointerDown: (event) => {
      if (drag || !canDragDeck() || event.button !== 0 || (event.target instanceof Element && event.target.closest("input,textarea,select,button,a,[role=button]")))
        return
      event.currentTarget.setPointerCapture(event.pointerId)
      drag = { element: event.currentTarget, pointerId: event.pointerId, start: event.clientX, started: performance.now(), last: event.clientX }
      event.preventDefault()
      setDragging(true)
    },
    onPointerMove: (event) => {
      if (!ownsDrag(event)) return
      drag!.last = event.clientX
      setDragOffset(drag!.last - drag!.start)
    },
    onPointerUp: (event) => {
      if (!ownsDrag(event)) return
      const offset = drag!.last - drag!.start
      const velocity = offset / Math.max(performance.now() - drag!.started, 1) * 1000
      const shouldMove = Math.abs(offset) > RADAR_SWIPE_THRESHOLD || Math.abs(velocity) > RADAR_SWIPE_VELOCITY_THRESHOLD
      moveDeck(shouldMove ? -Math.sign(offset) : 0)
    },
    onPointerCancel: cancelDrag,
    onLostPointerCapture: cancelDrag,
  }
  const handleCreate = async () => {
    const suggestion = activeSuggestion()
    const boardId = targetBoardId()
    if (isCreated() || !suggestion || !boardId) {
      return
    }
    await createAction.run(async () => {
      const result = await props.onCreate({
        boardId,
        ...createRadarLiveCardInput(suggestion, draftPatches()[suggestion.id]),
      })
      setIsCreated(true)
      const preview = deck()?.querySelector<HTMLElement>("[data-radar-active]") ?? null
      await props.onCreated(result.cardId, boardId, preview)
    })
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
  const radarActionStyle = createMemo(() => getRadarActionStyle(activeLiveCard()?.source.color ?? "blue"))
  function Controls() {
    return (
      <div class={cn("relative z-20 flex items-center gap-3 px-1", props.suggestions.length > 1 || discoveryLabel() ? "justify-between" : "justify-end")}>
        {(props.suggestions.length > 1 || discoveryLabel()) && (
          <div class="flex shrink-0 items-center gap-1">
            {props.suggestions.length > 1 && (
              <>
                <Button variant="ghost" size="icon" onClick={() => moveDeck(-1)} aria-label={i18n.t("previousRadarSuggestion")} title={i18n.t("previousRadarSuggestion")} class={cn("size-auto gap-0 p-0 [&_svg:not([class*='size-'])]:size-[1.2em]", RADAR_DECK_NAV_BUTTON_CLASS_NAME)}>
                  <PhArrowCircleLeft />
                </Button>
                <span class="min-w-8 text-center text-xs tabular-nums text-muted-foreground" aria-live="polite">
                  {`${activeIndex() + 1}/${props.suggestions.length}`}
                </span>
                <Button variant="ghost" size="icon" onClick={() => moveDeck(1)} aria-label={i18n.t("nextRadarSuggestion")} title={i18n.t("nextRadarSuggestion")} class={cn("size-auto gap-0 p-0 [&_svg:not([class*='size-'])]:size-[1.2em]", RADAR_DECK_NAV_BUTTON_CLASS_NAME, "rotate-180")}>
                  <PhArrowCircleLeft />
                </Button>
              </>
            )}
            {discoveryLabel() && <span class="ml-1 text-xs font-medium text-muted-foreground">{discoveryLabel()}</span>}
          </div>
        )}
        <div class="flex min-w-0 items-center gap-1.5 rounded-full bg-background p-1 ring-1 ring-foreground/10" style={radarActionStyle()}>
          <BoardSelect
            boards={props.boards}
            value={targetBoardId()}
            onValueChange={setTargetBoardId}
            ariaLabel={i18n.t("destinationBoard")}
            class="max-w-36 bg-foreground/5 text-xs hover:bg-foreground/8 data-expanded:bg-foreground/8"
          />
          <Button size="sm" onClick={handleCreate} disabled={isCreated() || createAction.isPending || targetBoardId() === undefined} aria-label={i18n.t("createLiveCard")} title={i18n.t("createLiveCard")} class="flex h-8 shrink-0 items-center gap-1 rounded-3xl bg-(--radar-action-card-bg) px-3.5 py-0.5 text-xs font-semibold transition-colors enabled:hover:bg-(--radar-action-card-bg-hover) enabled:hover:text-foreground">
            {createAction.isPending
              ? <PhCircleDashed class="animate-spin text-sm text-(--radar-action-chip-text)" />
              : <PhPlusCircle class="text-sm text-(--radar-action-chip-text)" />}
            {i18n.t("createLiveCard")}
          </Button>
          {createAction.error && <span role="alert" class="text-xs text-destructive">{createAction.error}</span>}
        </div>
      </div>
    )
  }
  return (
    <>
      {activeLiveCard() && (
        <section class="relative mx-auto min-w-0 w-full max-w-100 space-y-4" aria-label={i18n.t("radarSuggestions")} inert={createAction.isPending || isCreated()} aria-busy={createAction.isPending ? "true" : "false"}>
          <div class="flex min-w-0 justify-center">
            <div ref={setDeck} class={cn("relative isolate min-w-0 w-full overflow-visible", canDragDeck() && "cursor-grab active:cursor-grabbing")} style={{ height: "min(31.25rem, calc(100dvh - 8rem))" }}>
              <For each={radarLiveCards()} keyed={card => card.suggestion.id}>{(card, index) => <RadarStackCard index={index()} activeIndex={activeIndex()} count={props.suggestions.length} suggestionId={card().suggestion.id} liveCard={card().liveCard} Card={props.Card} dragOffset={dragOffset()} dragging={dragging()} onSelect={() => selectCard(index())} dragHandlers={dragHandlers} onPatchChange={patch => handleDraftFeedChange(card().suggestion.id, patch)} />}</For>
            </div>
          </div>
          <Controls />
        </section>
      )}
    </>
  )
}
