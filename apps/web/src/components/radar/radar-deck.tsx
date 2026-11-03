import type { JSX } from "@solidjs/web"
import type { MotionValue } from "motion"
import type { LiveCardPatch } from "@/lib/feed"
import type { ResolvedRadarSuggestion } from "@/lib/radar"
import type { LiveCardViewModel } from "@/typings/feed"
import { Button } from "@newsnext/ui/components/button"
import { cn } from "@newsnext/ui/lib/utils"
import confetti from "canvas-confetti"
import { animate, motionValue } from "motion"
import { createEffect, createMemo, createSignal, For, onSettled } from "solid-js"
import { BoardSelect } from "@/components/common/board-select"
import { PhArrowCircleLeft, PhCircleDashed, PhPlus, PhPlusCircle } from "@/components/icons/ph"
import { LiveCard } from "@/components/live-card"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useI18n } from "@/hooks/use-i18n"
import { mergeLiveCardPatch } from "@/lib/feed"
import { createRadarLiveCard, createRadarLiveCardInput } from "@/lib/radar"
import { boards as storeBoards, createLiveCard as storeCreateLiveCard } from "@/store/board"
import { currentBoardId as storeCurrentBoardId } from "@/store/settings"

const RADAR_SWIPE_THRESHOLD = 90
const RADAR_SWIPE_VELOCITY_THRESHOLD = 500
const RADAR_CARD_GAP = 8
const RADAR_DECK_SPRING = { type: "spring", stiffness: 300, damping: 30 } as const
const RADAR_CELEBRATION_DURATION = 900
const RADAR_DECK_NAV_BUTTON_CLASS_NAME = "border-0 text-xl opacity-50 enabled:hover:opacity-85 enabled:active:not-aria-[haspopup]:translate-y-0"
const RADAR_CONFETTI_COLORS: Record<LiveCardViewModel["source"]["color"], string> = {
  red: "#f87171",
  pink: "#f472b6",
  fuchsia: "#e879f9",
  purple: "#c084fc",
  indigo: "#818cf8",
  blue: "#60a5fa",
  cyan: "#22d3ee",
  teal: "#2dd4bf",
  green: "#4ade80",
  amber: "#fbbf24",
  orange: "#fb923c",
  slate: "#94a3b8",
}
function getRadarTrackX(index: number, trackItemOffset: number): number {
  return -(index * trackItemOffset)
}
interface RadarActionStyle extends JSX.CSSProperties {
  "--radar-action-card-bg": string
  "--radar-action-card-bg-hover": string
  "--radar-action-chip-text": string
}
function getRadarActionStyle(color: LiveCardViewModel["source"]["color"]): RadarActionStyle {
  return {
    "--radar-action-card-bg": `color-mix(in oklab, var(--color-${color}-400) 40%, transparent)`,
    "--radar-action-card-bg-hover": `color-mix(in oklab, var(--color-${color}-400) 52%, transparent)`,
    "--radar-action-chip-text": `var(--color-${color}-400)`,
  }
}
interface RadarConfettiOptions {
  color: LiveCardViewModel["source"]["color"]
  originElement: HTMLElement | null
}
function launchRadarConfetti(options: RadarConfettiOptions): void {
  const rect = options.originElement?.getBoundingClientRect()
  const origin = rect
    ? {
        x: (rect.left + rect.width / 2) / window.innerWidth,
        y: (rect.top + rect.height / 2) / window.innerHeight,
      }
    : { x: 0.18, y: 0.92 }
  const activeColor = RADAR_CONFETTI_COLORS[options.color]
  void confetti({
    particleCount: 56,
    angle: 78,
    spread: 72,
    startVelocity: 34,
    decay: 0.91,
    gravity: 0.9,
    ticks: 58,
    scalar: 0.72,
    origin,
    colors: [activeColor, "#fbbf24", "#fb7185", "#f8fafc"],
    shapes: ["square", "circle"],
    disableForReducedMotion: true,
    zIndex: 50,
  })
}
interface RadarTrackCardProps {
  index: number
  liveCard: LiveCardViewModel
  trackItemOffset: number
  x: MotionValue<number>
  onDragHandlePointerDown: (event: (PointerEvent & {
    currentTarget: HTMLDivElement
    target: Element
  })) => void
  onPatchChange: (patch: LiveCardPatch) => void
}
function RadarTrackCard(props: RadarTrackCardProps) {
  let element: HTMLDivElement | undefined
  createEffect(() => [props.x, props.index, props.trackItemOffset] as const, ([x, index, offset]) => {
    const update = (position: number) => {
      if (element) {
        const delta = (position + index * offset) / Math.max(offset, 1)
        element.style.transform = `translateY(${Math.abs(delta) * 20}px) rotate(${delta * 7}deg)`
      }
    }
    update(x.get())
    return x.on("change", update)
  })
  return (
    <div
      ref={(node) => {
        element = node
      }}
      class="relative w-full shrink-0 origin-bottom will-change-transform"
      style={{ height: "var(--radar-card-height, 31.25rem)" }}
    >
      <div class="h-full w-full" style={{ "touch-action": "pan-y" }} onPointerDown={event => props.onDragHandlePointerDown(event)}>
        <LiveCard feed={props.liveCard} target={{ kind: "draft", onPatchChange: props.onPatchChange }} class="h-full w-full overflow-hidden rounded-3xl" />
      </div>
    </div>
  )
}
interface RadarDeckProps {
  layout?: "dialog" | "window"
  onCreationStart?: (cardId: string, feedElement: HTMLElement | null) => Promise<void> | void
  onBoardChange?: (boardId: string) => void
  onCreated: () => void
  suggestions: ResolvedRadarSuggestion[]
}
interface RadarDeckContentProps extends RadarDeckProps {
  initialBoardId?: string
}
export function RadarDeck(props: RadarDeckProps) {
  const boards = storeBoards
  const currentBoardId = storeCurrentBoardId
  const initialBoardId = createMemo(() => boards().find(board => board.id === currentBoardId())?.id
    ?? boards()[0]?.id)
  const deckKey = createMemo(() => props.suggestions.map(suggestion => suggestion.id).join("\0"))
  return (<For each={[deckKey()]}>{() => <RadarDeckContent layout={props.layout} initialBoardId={initialBoardId()} onCreated={props.onCreated} onCreationStart={props.onCreationStart} onBoardChange={props.onBoardChange} suggestions={props.suggestions} />}</For>)
}
function RadarDeckContent(props: RadarDeckContentProps) {
  const i18n = useI18n()
  const createLiveCard = storeCreateLiveCard
  const [targetBoardId, setTargetBoardId] = createSignal(() => props.initialBoardId)
  const [activeIndex, setActiveIndex] = createSignal(0)
  const [draftPatches, setDraftPatches] = createSignal<Record<string, LiveCardPatch>>({})
  const [trackItemOffset, setTrackItemOffset] = createSignal(1)
  const [hasMeasuredDeck, setHasMeasuredDeck] = createSignal(false)
  const [isCreated, setIsCreated] = createSignal(false)
  const createAction = useAsyncAction(() => i18n.t("createLiveCardFailed"))
  const actionRef = { current: null as HTMLDivElement | null }
  const [deck, setDeck] = createSignal<HTMLDivElement | null>(null, { ownedWrite: true })
  const x = motionValue(0)
  let track: HTMLDivElement | undefined, stopDrag: (() => void) | undefined, stopAnimation: (() => void) | undefined
  onSettled(() => {
    const update = (position: number) => {
      if (track)
        track.style.transform = `translateX(${position}px)`
    }
    update(x.get())
    const stop = x.on("change", update)
    return () => {
      stop()
      stopDrag?.()
      stopAnimation?.()
      x.destroy()
    }
  })
  createEffect(() => [props.onCreated, isCreated(), props.onCreationStart] as const, ([onCreated, currentIsCreated, currentOnCreationStart]) => {
    if (!currentIsCreated || currentOnCreationStart)
      return
    const timeout = window.setTimeout(onCreated, RADAR_CELEBRATION_DURATION)
    return () => window.clearTimeout(timeout)
  })
  createEffect(() => [activeIndex(), trackItemOffset(), x] as const, ([currentActiveIndex, currentTrackItemOffset, currentX]) => {
    const targetX = getRadarTrackX(currentActiveIndex, currentTrackItemOffset)
    stopAnimation?.()
    const controls = animate(currentX, targetX, RADAR_DECK_SPRING)
    stopAnimation = () => controls.stop()
    return () => {
      controls.stop()
    }
  })
  createEffect(deck, (node) => {
    if (!node)
      return
    const measure = () => {
      if (node.clientWidth === 0)
        return
      setTrackItemOffset(node.clientWidth + RADAR_CARD_GAP)
      setHasMeasuredDeck(true)
    }
    measure()
    const resizeObserver = new ResizeObserver(measure)
    resizeObserver.observe(node)
    return () => resizeObserver.disconnect()
  })
  const radarLiveCards = createMemo(() => {
    return props.suggestions.map(suggestion => ({
      suggestion,
      liveCard: createRadarLiveCard(suggestion, draftPatches()[suggestion.id]),
    }))
  })
  const activeSuggestion = createMemo(() => props.suggestions[activeIndex()])
  const discoveryLabel = createMemo(() => activeSuggestion()?.kind === "rss" ? "RSS" : undefined)
  const activeLiveCard = createMemo(() => radarLiveCards()[activeIndex()]?.liveCard ?? null)
  const canGoPrevious = createMemo(() => activeIndex() > 0)
  const canGoNext = createMemo(() => activeIndex() < props.suggestions.length - 1)
  const canDragDeck = createMemo(() => hasMeasuredDeck() && props.suggestions.length > 1)
  const moveDeck = (direction: number) => {
    setActiveIndex(prev => Math.min(Math.max(prev + direction, 0), props.suggestions.length - 1))
  }
  const handleDragEnd = (_: MouseEvent | TouchEvent | PointerEvent, info: {
    offset: {
      x: number
    }
    velocity: {
      x: number
    }
  }) => {
    const shouldMovePrevious = info.offset.x > RADAR_SWIPE_THRESHOLD || info.velocity.x > RADAR_SWIPE_VELOCITY_THRESHOLD
    const shouldMoveNext = info.offset.x < -RADAR_SWIPE_THRESHOLD || info.velocity.x < -RADAR_SWIPE_VELOCITY_THRESHOLD
    const fallbackTargetX = getRadarTrackX(activeIndex(), trackItemOffset())
    if (shouldMovePrevious && canGoPrevious()) {
      moveDeck(-1)
      return
    }
    if (shouldMoveNext && canGoNext()) {
      moveDeck(1)
      return
    }
    void animate(x, fallbackTargetX, RADAR_DECK_SPRING)
  }
  const dragConstraints = createMemo(() => ({
    left: -trackItemOffset() * Math.max(props.suggestions.length - 1, 0),
    right: 0,
  }))
  const handleDragHandlePointerDown = (event: (PointerEvent & {
    currentTarget: HTMLDivElement
    target: Element
  })) => {
    if (!canDragDeck()) {
      return
    }
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest("input,textarea,select,button,a,[role=button]")))
      return
    stopDrag?.()
    stopAnimation?.()
    const start = event.clientX
    const origin = x.get()
    const started = performance.now()
    let last = start
    const move = (next: PointerEvent) => {
      last = next.clientX
      const position = origin + last - start
      const { left, right } = dragConstraints()
      x.set(position < left ? left + (position - left) * 0.4 : position > right ? right + (position - right) * 0.4 : position)
    }
    const finish = (next: PointerEvent) => {
      const offset = last - start
      stopDrag?.()
      handleDragEnd(next, { offset: { x: offset }, velocity: { x: offset / Math.max(performance.now() - started, 1) * 1000 } })
    }
    const cancel = () => {
      stopDrag?.()
      void animate(x, getRadarTrackX(activeIndex(), trackItemOffset()), RADAR_DECK_SPRING)
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", finish, { once: true })
    window.addEventListener("pointercancel", cancel, { once: true })
    stopDrag = () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", finish)
      window.removeEventListener("pointercancel", cancel)
      stopDrag = undefined
    }
  }
  const trackStyle = createMemo(() => ({
    "gap": `${RADAR_CARD_GAP}px`,
    "touch-action": "pan-y" as const,
  }))
  const handleCreate = async () => {
    if (isCreated() || !activeSuggestion() || !activeLiveCard() || !targetBoardId()) {
      return
    }
    await createAction.run(async () => {
      const result = await createLiveCard({
        boardId: targetBoardId()!,
        ...createRadarLiveCardInput(activeSuggestion()!, draftPatches()[activeSuggestion()!.id]),
      })
      setIsCreated(true)
      launchRadarConfetti({
        color: activeLiveCard()!.source.color,
        originElement: actionRef.current,
      })
      if (props.onCreationStart) {
        const feedElement = deck()?.children[0]?.children[activeIndex()]
        await props.onCreationStart(result.cardId, feedElement instanceof HTMLElement ? feedElement : null)
        props.onCreated()
      }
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
      <div class={cn("flex items-center gap-3 px-1", props.layout === "window" && "radar-window-toolbar", props.suggestions.length > 1 || discoveryLabel() ? "justify-between" : "justify-end")}>
        {(props.suggestions.length > 1 || discoveryLabel()) && (
          <div class="flex shrink-0 items-center gap-1">
            {props.suggestions.length > 1 && (
              <>
                <Button variant="ghost" size="icon" onClick={() => moveDeck(-1)} disabled={!canGoPrevious()} aria-label={i18n.t("previousRadarSuggestion")} title={i18n.t("previousRadarSuggestion")} class={cn("size-auto gap-0 p-0 [&_svg:not([class*='size-'])]:size-[1.2em]", RADAR_DECK_NAV_BUTTON_CLASS_NAME, !canGoPrevious() && "opacity-20")}>
                  <PhArrowCircleLeft />
                </Button>
                <span class="min-w-8 text-center text-xs tabular-nums text-muted-foreground" aria-live="polite">
                  {`${activeIndex() + 1}/${props.suggestions.length}`}
                </span>
                <Button variant="ghost" size="icon" onClick={() => moveDeck(1)} disabled={!canGoNext()} aria-label={i18n.t("nextRadarSuggestion")} title={i18n.t("nextRadarSuggestion")} class={cn("size-auto gap-0 p-0 [&_svg:not([class*='size-'])]:size-[1.2em]", RADAR_DECK_NAV_BUTTON_CLASS_NAME, "rotate-180", !canGoNext() && "opacity-20")}>
                  <PhArrowCircleLeft />
                </Button>
              </>
            )}
            {discoveryLabel() && <span class="ml-1 text-xs font-medium text-muted-foreground">{discoveryLabel()}</span>}
          </div>
        )}
        <div
          ref={(element) => {
            actionRef.current = element
          }}
          class={cn("flex min-w-0 items-center", props.layout === "window" ? "gap-2" : "gap-1.5 rounded-full bg-background p-1 ring-1 ring-foreground/10")}
          style={radarActionStyle()}
        >
          <BoardSelect
            value={targetBoardId()}
            onValueChange={(boardId) => {
              setTargetBoardId(boardId)
              props.onBoardChange?.(boardId)
            }}
            ariaLabel={i18n.t("destinationBoard")}
            align="end"
            showIndicator={props.layout === "window"}
            class={cn("min-w-0 border-0 text-xs shadow-none", props.layout === "window" ? "h-7 max-w-28 gap-1.5 bg-foreground/5 px-2.5 font-medium text-muted-foreground ring-0 hover:bg-foreground/10 hover:text-foreground" : "max-w-36 bg-transparent hover:bg-foreground/5")}
          />
          <Button size="sm" onClick={handleCreate} disabled={isCreated() || createAction.isPending || targetBoardId() === undefined} aria-label={i18n.t("createLiveCard")} title={i18n.t("createLiveCard")} class={cn("flex shrink-0 items-center gap-1 rounded-3xl bg-(--radar-action-card-bg) text-xs font-semibold transition-colors enabled:hover:bg-(--radar-action-card-bg-hover) enabled:hover:text-foreground", props.layout === "window" ? "h-7 px-3 py-0" : "h-8 px-3.5 py-0.5")}>
            {createAction.isPending
              ? <PhCircleDashed class="animate-spin text-sm text-(--radar-action-chip-text)" />
              : props.layout === "window"
                ? <PhPlus class="text-sm text-(--radar-action-chip-text)" />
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
      {activeSuggestion() && activeLiveCard() && (
        <section class={cn("relative mx-auto w-full space-y-2", props.layout !== "window" && "max-w-100")} aria-label={i18n.t("radarSuggestions")}>
          {props.layout === "window" && <Controls />}
          <div class="flex justify-center overflow-visible">
            <div ref={setDeck} class={cn("relative isolate w-full overflow-visible before:absolute before:inset-0 before:-z-10 before:rounded-3xl before:bg-background before:content-['']", props.layout !== "window" && "max-w-100")}>
              <div
                ref={(node) => {
                  track = node
                }}
                class={cn("flex will-change-transform", canDragDeck() && "cursor-grab active:cursor-grabbing")}
                style={trackStyle()}
              >
                <For each={radarLiveCards()} keyed={card => card.suggestion.id}>{(card, index) => <>{card().liveCard && <RadarTrackCard index={index()} liveCard={card().liveCard!} trackItemOffset={trackItemOffset()} x={x} onDragHandlePointerDown={handleDragHandlePointerDown} onPatchChange={patch => handleDraftFeedChange(card().suggestion.id, patch)} />}</>}</For>
              </div>
            </div>
          </div>
          {props.layout !== "window" && <Controls />}
        </section>
      )}
    </>
  )
}
