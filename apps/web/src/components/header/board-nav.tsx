import type { BoardDragLayout } from "./board-nav-drag"
import type { BoardPlacement } from "./board-placement"
import type { BoardDeleteAction, BoardDialogTarget } from "@/components/board-dialog"
import type { HeaderNotification } from "@/components/header/notification"
import type { Board, BoardCreateInput, BoardLayer } from "@/lib/board"
import { buttonClassName } from "@newsnext/ui/components/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@newsnext/ui/components/dropdown-menu"
import { useScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"
import { prefersReducedMotion } from "@newsnext/ui/lib/animate"
import { useNavigate, useParams, useSearch } from "@tanstack/solid-router"
import { createEffect, createMemo, createSignal, For, lazy, Loading, onSettled } from "solid-js"
import { PhCircleDashed, PhFileArrowUp, PhPlus, PhPlusCircle } from "@/components/icons/ph"
import { resetBoardScrollPosition } from "@/hooks/use-board-scroll-restoration"
import { useHotkeys } from "@/hooks/use-hotkeys"
import { useI18n } from "@/hooks/use-i18n"
import { getAdjacentBoardId } from "@/lib/board"
import { boards as storeBoards, createBoard as storeCreateBoard, createBoardFromOpml as storeCreateBoardFromOpml, deleteBoard as storeDeleteBoard, updateBoard as storeUpdateBoard } from "@/store/board"
import { currentBoardId as storeCurrentBoardId } from "@/store/settings"
import { AddCardDialog } from "./add-card-dialog"
import { centeredBoardRow, createBoardNavDrag } from "./board-nav-drag"
import { BoardPull } from "./board-pull"
import { BoardNavItem } from "./board-nav-item"
import { animateBoardPlacement } from "./board-placement"

const BoardDialog = lazy(() => import("@/components/board-dialog"), { export: "BoardDialog" })
const AddWidgetDialog = lazy(() => import("./add-widget-dialog"), { export: "AddWidgetDialog" })

// The clip and label track must travel together to keep the pressed label still.
const stripMotion = "duration-(--strip-duration) ease-(--strip-ease) motion-reduce:transition-none"
const INTERACTIVE_BOARD_NAV_SELECTOR = [
  "button",
  "input",
  "textarea",
  "select",
  "[contenteditable]",
  "[role=dialog]",
  "[role=menu]",
  "[role=tab]",
  "[role=slider]",
  "[role=menuitem]",
  "[role=listbox]",
  "[role=option]",
].join(", ")
interface BoardNavProps {
  onNotify: (notification: HeaderNotification) => void
}
export function BoardNav(props: BoardNavProps) {
  const i18n = useI18n()
  const boards = createMemo(storeBoards)
  const navigate = useNavigate()
  const scroll = useScrollProgressContext()
  const routeSearch = useSearch({ strict: false })
  const routeParams = useParams({ strict: false })
  const currentBoardId = createMemo(() => routeParams().boardId ?? storeCurrentBoardId())
  const adjacentBoard = (offset: -1 | 1) => createMemo(() => {
    const id = getAdjacentBoardId(boards(), currentBoardId(), offset)
    return boards().find(board => board.id === id)
  })
  const previousBoard = adjacentBoard(-1)
  const nextBoard = adjacentBoard(1)
  const addBoard = storeCreateBoard
  const addBoardFromOpml = storeCreateBoardFromOpml
  const updateBoard = storeUpdateBoard
  const deleteBoard = storeDeleteBoard
  const currentBoard = createMemo(() => boards().find(board => board.id === currentBoardId()))
  const currentLayer = () => routeSearch().layer ?? currentBoard()?.layer
  const [creator, setCreator] = createSignal<{ boardId: string, layer: BoardLayer }>()
  const creatorBoard = createMemo(() => creator()?.boardId === currentBoardId() ? currentBoard() : undefined)
  const closeCreator = () => setCreator(undefined)
  const [dialogTarget, setDialogTarget] = createSignal<BoardDialogTarget | null>(null)
  const [isImporting, setIsImporting] = createSignal(false)
  const boardLayers = new Map<string, BoardLayer>()
  const opmlInputRef = { current: null as HTMLInputElement | null }
  const [pendingBoardId, setPendingBoardId] = createSignal<string | null>(null)
  const selectedId = createMemo(() => pendingBoardId() ?? currentBoardId())
  const [widths, setWidths] = createSignal(new Map<string, number>())
  // Keep the visual order fixed until the released Board has settled.
  const [strip, setStrip] = createSignal<{ phase: "expanded" | "collapsing", layout: BoardDragLayout, anchor: number, row: readonly Board[] } | null>(null)
  const row = createMemo(() => strip()?.row ?? centeredBoardRow(boards(), selectedId(), widths()))
  const currentIndex = createMemo(() => row().findIndex(board => board.id === selectedId()))
  const expanded = createMemo(() => strip()?.phase === "expanded")
  const preview = () => expanded() ? strip()?.layout : undefined
  const column = createMemo(() => strip()?.layout.vertical)
  const horizontal = createMemo(() => column() ? undefined : preview())
  const activeIndex = createMemo(() => preview()?.index ?? currentIndex())
  const [keyboardTarget, setKeyboardTarget] = createSignal<string | null>(null)
  let nav!: HTMLDivElement
  const [track, setTrack] = createSignal<HTMLDivElement | null>(null)
  const edges = createMemo(() => {
    const sizes = widths()
    const positions = [0]
    for (const board of row())
      positions.push(positions[positions.length - 1]! + (sizes.get(board.id) ?? 0))
    return positions
  })
  const start = () => edges()[currentIndex()] ?? 0
  const width = () => widths().get(selectedId()) ?? 0
  const vertical = createMemo(() => expanded() ? column() : undefined)
  const coversCreate = () => !!(vertical() || horizontal()?.after)
  const left = () => vertical()?.left ?? -(horizontal()?.before ?? 0)
  const right = () => {
    const axis = vertical()
    return axis ? width() - axis.width - axis.left : -(horizontal()?.after ?? 0)
  }
  const columnIndex = (index: number) => (index - (column()?.first ?? 0) + row().length) % row().length
  const columnTop = (index: number) => columnIndex(index) * (column()?.rowHeight ?? 0)
  const top = () => column() ? -(preview()?.before ?? 0) : 0
  const bottom = () => column() ? -(preview()?.after ?? 0) : 0
  // Start an upward drag with the previous cell just above the clip.
  const anchorTop = () => columnTop(strip()?.anchor ?? 0)
  const trackOffset = () => {
    if (!column())
      return `translateX(${-(horizontal()?.offset ?? 0)}px)`
    return `translateY(${-(preview()?.offset ?? columnTop(currentIndex()))}px)`
  }
  const measuredBoards = createMemo(() => strip()?.row ?? boards())
  createEffect(() => [track(), measuredBoards()] as const, ([element]) => {
    if (!element)
      return
    const items = element.querySelectorAll<HTMLElement>("[data-board-tab]")
    const measure = () => {
      const style = items[0] && getComputedStyle(items[0])
      const spacing = style ? Number.parseFloat(style.marginLeft) + Number.parseFloat(style.marginRight) : 0
      const measured = new Map<string, number>()
      for (const item of items)
        measured.set(item.dataset.boardTab!, item.getBoundingClientRect().width + spacing)
      setWidths(measured)
    }
    const observer = new ResizeObserver(measure)
    items.forEach(item => observer.observe(item))
    measure()
    return () => observer.disconnect()
  })
  const drag = createBoardNavDrag({
    edges,
    columnAnchor: () => nav.getBoundingClientRect(),
    current: currentIndex,
    preview(layout) {
      if (layout) {
        setKeyboardTarget(null)
        setStrip({ phase: "expanded", layout, anchor: currentIndex(), row: row() })
        return
      }
      const last = strip()
      setStrip(last && !prefersReducedMotion() ? { ...last, phase: "collapsing" } : null)
    },
    select(index) {
      const id = row()[index]?.id
      if (!id)
        return
      // Collapse onto the released cell while the router commits the change.
      setPendingBoardId(id)
      void openBoard(id).finally(() => {
        if (pendingBoardId() === id)
          setPendingBoardId(null)
      })
    },
  })
  onSettled(() => drag.cancel)
  function openBoard(boardId: string) {
    const layer = routeSearch().layer
    if (layer) {
      boardLayers.set(currentBoardId(), layer)
    } else {
      boardLayers.delete(currentBoardId())
    }
    return navigate({
      to: "/board/$boardId",
      params: { boardId },
      search: { layer: boardLayers.get(boardId) },
    })
  }
  function switchBoard(offset: -1 | 1, event: KeyboardEvent): void {
    const target = event.target
    if (target instanceof HTMLElement) {
      const interactive = target.closest<HTMLElement>(INTERACTIVE_BOARD_NAV_SELECTOR)
      if (interactive && !interactive.hasAttribute("data-board-tab")) {
        return
      }
    }
    const nextBoardId = getAdjacentBoardId(boards(), currentBoardId(), offset)
    if (!nextBoardId)
      return
    event.preventDefault()
    event.stopPropagation()
    setStrip(null)
    setKeyboardTarget(nextBoardId)
    openBoard(nextBoardId)
  }
  useHotkeys(() => [
    {
      hotkey: "ArrowLeft",
      callback: event => switchBoard(-1, event),
      options: {
        meta: {
          name: i18n.t("previousBoard"),
        },
      },
    },
    {
      hotkey: "ArrowRight",
      callback: event => switchBoard(1, event),
      options: {
        meta: {
          name: i18n.t("nextBoard"),
        },
      },
    },
  ], {
    preventDefault: false,
    requireReset: true,
    stopPropagation: false,
  })
  async function handleCreate(input: BoardCreateInput): Promise<void> {
    const result = await addBoard(input)
    if (result?.boardId) {
      openBoard(result.boardId)
    }
  }
  function switchLayer(boardId: string, layer: BoardLayer) {
    return navigate({ to: "/board/$boardId", params: { boardId }, search: { layer }, replace: true })
  }
  async function openCreator(layer: BoardLayer) {
    const board = currentBoard()
    if (!board) return
    if (currentLayer() !== layer) await switchLayer(board.id, layer)
    if (currentBoardId() === board.id) setCreator({ boardId: board.id, layer })
  }
  function handleCreated(placement: BoardPlacement) {
    const { boardId, kind } = placement
    const layer = kind === "widget" ? "next" : "now"
    return animateBoardPlacement(placement, () => {
      closeCreator()
      if (currentBoardId() !== boardId) return
      // Both layers prepend new items. Reset before capturing the final position.
      const active = currentLayer() === layer
      resetBoardScrollPosition(boardId, layer, active ? scroll.rootScrollContainer : null)
      if (!active) void switchLayer(boardId, layer).catch(console.error)
    })
  }
  async function handleDelete(boardId: string, action: BoardDeleteAction): Promise<void> {
    const destinationBoardId = action.mode === "transfer"
      ? action.targetBoardId
      : boards().find(board => board.id !== boardId)?.id
    if (!destinationBoardId)
      return
    await deleteBoard({ boardId, ...action })
    openBoard(destinationBoardId)
  }
  async function handleOpmlImport(event: (Event & {
    currentTarget: HTMLInputElement
    target: HTMLInputElement
  })): Promise<void> {
    const input = event.currentTarget
    const file = input.files?.[0]
    if (!file)
      return
    setIsImporting(true)
    try {
      const result = await addBoardFromOpml(await file.text())
      if (result.boardId)
        openBoard(result.boardId)
    } catch (error) {
      props.onNotify({
        title: i18n.t("importOpmlFailed"),
        description: error instanceof Error
          ? error.message
          : i18n.t("importOpmlFallback"),
        tone: "error",
      })
    } finally {
      input.value = ""
      setIsImporting(false)
    }
  }
  return (
    <>
      <div
        ref={nav}
        data-cover-create={coversCreate() ? "" : undefined}
        data-board-column={column() ? "" : undefined}
        data-board-nav={strip()?.phase ?? "compact"}
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget && event.animationName === "board-nav-settle" && strip()?.phase === "collapsing")
            setStrip(null)
        }}
        class="pointer-events-auto relative flex items-center pr-1"
        style={{
          "--strip-top": `${top()}px`,
          "--strip-bottom": `${bottom()}px`,
          "--strip-left": `${left()}px`,
          "--strip-right": `${right()}px`,
        }}
      >
        <div aria-hidden="true" class="board-nav-surface island-pill absolute h-auto! rounded-(--radius-nav)!" />
        <div
          class={`relative h-10 touch-none transition-[width] ${stripMotion}`}
          style={{ width: `${width()}px` }}
          onPointerDown={drag.down}
          onPointerMove={drag.move}
          onPointerUp={drag.up}
          onPointerCancel={drag.cancel}
          onLostPointerCapture={drag.cancel}
          onClick={(event) => {
            if (drag.shouldEdit(event) && currentIndex() >= 0)
              setDialogTarget({ mode: "edit", boardId: currentBoardId() })
          }}
        >
          <div
            class="board-nav-clip absolute z-20 overflow-clip rounded-(--radius-nav)"
            style={{ "mask-image": preview()?.mask }}
          >
            <div
              ref={setTrack}
              class={`board-nav-track relative isolate flex items-center ${column() ? "w-full flex-col" : "h-full w-max"} ${stripMotion}`}
              style={{
                left: column() ? "0px" : `calc(${horizontal()?.before ?? 0}px - ${start()}px)`,
                top: `${-anchorTop()}px`,
                translate: `0 ${anchorTop()}px`,
                transform: trackOffset(),
              }}
            >
              <span
                aria-hidden="true"
                class={`board-nav-indicator primary-surface pointer-events-none absolute left-1 -z-10 h-8 rounded-full bg-theme-500 ${row()[activeIndex()]?.color ?? ""}`}
                style={{
                  top: `calc(var(--spacing) + ${anchorTop()}px)`,
                  width: column() ? "calc(100% - 2 * var(--spacing))" : `calc(${widths().get(row()[activeIndex()]?.id ?? "") ?? 0}px - 2 * var(--spacing))`,
                  transform: column() ? "none" : `translateX(${edges()[activeIndex()] ?? 0}px)`,
                  translate: column() ? `0 ${columnTop(activeIndex()) - anchorTop()}px` : "none",
                }}
              />
              <For each={row()} keyed={board => board.id}>
                {(board, index) => (
                  <BoardNavItem
                    style={column() ? { order: columnIndex(index()) } : undefined}
                    data-board-tab={board().id}
                    data-keyboard-target={keyboardTarget() === board().id && index() === currentIndex() ? "" : undefined}
                    name={board().name}
                    active={index() === activeIndex()}
                    editable={!strip() && index() === currentIndex()}
                    class={`mx-1 min-w-14 ${column() ? "my-1 h-8 w-max" : ""} touch-none px-3 transition-colors motion-safe:enabled:active:not-aria-[haspopup]:scale-100 ${expanded() ? "focus-visible:ring-0" : ""}`}
                    labelClass="max-w-36 sm:max-w-44"
                    aria-current={!expanded() && index() === currentIndex() ? "page" : undefined}
                    aria-hidden={index() === currentIndex() ? undefined : "true"}
                    tabindex={index() === currentIndex() ? 0 : -1}
                    data-selected={index() === activeIndex() ? "" : undefined}
                    title={strip() ? undefined : i18n.t("editBoard")}
                  />
                )}
              </For>
            </div>
          </div>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger class={buttonClassName({ variant: "ghost", size: "icon", class: "board-nav-create relative size-8 shrink-0 text-muted-foreground enabled:hover:bg-foreground/5" })} type="button" disabled={isImporting()} aria-label={i18n.t("createMenu")} title={i18n.t("createMenu")}>
            {isImporting() ? <PhCircleDashed class="animate-spin" /> : <PhPlusCircle />}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" class="w-60">
            <DropdownMenuItem disabled={!currentBoard()} onSelect={() => void openCreator("now").catch(console.error)}>
              <PhPlus />
              {i18n.t("createLiveCard")}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!currentBoard()} onSelect={() => void openCreator("next").catch(console.error)}>
              <PhPlus />
              {i18n.t("createLiveWidget")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialogTarget({ mode: "create" })}>
              <PhPlusCircle />
              {i18n.t("createBoard")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => opmlInputRef.current?.click()}>
              <PhFileArrowUp />
              {i18n.t("createBoardFromOpml")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <input
          ref={(element) => {
            opmlInputRef.current = element
          }}
          type="file"
          accept=".opml,.xml,text/x-opml,text/xml,application/xml"
          class="sr-only"
          onInput={event => void handleOpmlImport(event)}
        />
      </div>
      {previousBoard() && nextBoard() && !dialogTarget() && !creatorBoard() && <BoardPull previous={previousBoard()!} next={nextBoard()!} onOpen={openBoard} />}
      {creatorBoard() && creator()?.layer === "now" && <AddCardDialog board={creatorBoard()!} onClose={closeCreator} onCreated={handleCreated} />}
      {creatorBoard() && creator()?.layer === "next" && <Loading fallback={null}><AddWidgetDialog board={creatorBoard()!} onClose={closeCreator} onCreated={handleCreated} /></Loading>}
      {dialogTarget() && <Loading fallback={null}><BoardDialog boards={boards()} currentBoardId={currentBoardId()} target={dialogTarget()!} onClose={() => setDialogTarget(null)} onCreate={handleCreate} onDelete={handleDelete} onUpdate={updateBoard} /></Loading>}
    </>
  )
}
