import type { BoardDragLayout } from "./board-nav-drag"
import type { BoardDeleteAction, BoardDialogTarget } from "@/components/board-dialog"
import type { HeaderNotification } from "@/components/header/notification"
import type { Board, BoardCreateInput, BoardLayer } from "@/lib/board"
import { buttonClassName } from "@newsnext/ui/components/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@newsnext/ui/components/dropdown-menu"
import { PillGroupIndicator, pillGroupItemClassName } from "@newsnext/ui/components/pill-group"
import { prefersReducedMotion } from "@newsnext/ui/lib/animate"
import { useNavigate, useParams, useSearch } from "@tanstack/solid-router"
import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js"
import { BoardDialog } from "@/components/board-dialog"
import { PhCircleDashed, PhFileArrowUp, PhPlusCircle } from "@/components/icons/ph"
import { useHotkeys } from "@/hooks/use-hotkeys"
import { useI18n } from "@/hooks/use-i18n"
import { getAdjacentBoardId } from "@/lib/board"
import { boards as storeBoards, createBoard as storeCreateBoard, createBoardFromOpml as storeCreateBoardFromOpml, deleteBoard as storeDeleteBoard, updateBoard as storeUpdateBoard } from "@/store/board"
import { currentBoardId as storeCurrentBoardId } from "@/store/settings"
import { centeredBoardRow, createBoardNavDrag, rotateBoards } from "./board-nav-drag"
import { BoardNavItem } from "./board-nav-item"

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
  const routeSearch = useSearch({ strict: false })
  const routeParams = useParams({ strict: false })
  const currentBoardId = createMemo(() => routeParams().boardId ?? storeCurrentBoardId())
  const addBoard = storeCreateBoard
  const addBoardFromOpml = storeCreateBoardFromOpml
  const updateBoard = storeUpdateBoard
  const deleteBoard = storeDeleteBoard
  const [dialogTarget, setDialogTarget] = createSignal<BoardDialogTarget | null>(null)
  const [isImporting, setIsImporting] = createSignal(false)
  const boardLayers = new Map<string, BoardLayer>()
  const opmlInputRef = { current: null as HTMLInputElement | null }
  const [pendingBoardId, setPendingBoardId] = createSignal<string | null>(null)
  const selectedId = createMemo(() => pendingBoardId() ?? currentBoardId())
  const [widths, setWidths] = createSignal(new Map<string, number>())
  // Keep the visual order fixed until the released Board has settled.
  const [strip, setStrip] = createSignal<{ phase: "expanded" | "collapsing", layout: BoardDragLayout, row: readonly Board[] } | null>(null)
  const row = createMemo(() => strip()?.row ?? centeredBoardRow(boards(), selectedId(), widths()))
  const currentIndex = createMemo(() => row().findIndex(board => board.id === selectedId()))
  const expanded = createMemo(() => strip()?.phase === "expanded")
  const preview = () => expanded() ? strip()?.layout : undefined
  const column = createMemo(() => strip()?.layout.vertical)
  const horizontal = createMemo(() => column() ? undefined : preview())
  const activeIndex = createMemo(() => horizontal()?.index ?? currentIndex())
  const [keyboardTarget, setKeyboardTarget] = createSignal<string | null>(null)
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
    current: currentIndex,
    preview(layout) {
      if (layout) {
        setKeyboardTarget(null)
        setStrip({ phase: "expanded", layout, row: row() })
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
        data-board-column={column() ? "" : undefined}
        data-board-nav={strip()?.phase ?? "compact"}
        onTransitionEnd={(event) => {
          if (event.target === event.currentTarget && event.propertyName === "z-index" && !expanded())
            setStrip(null)
        }}
        class="pointer-events-auto relative flex items-center pr-1"
      >
        <div
          aria-hidden="true"
          class="board-nav-surface island-pill absolute inset-y-0 motion-reduce:transition-none"
          style={{
            "left": `-${horizontal()?.before ?? 0}px`,
            "right": horizontal()?.after ? `calc(2.25rem - ${horizontal()?.after}px)` : "0px",
            "z-index": horizontal()?.after ? 10 : 0,
          }}
        />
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
            class={`absolute inset-y-0 z-20 overflow-clip rounded-full transition-[left,right] ${stripMotion}`}
            style={{
              "left": `-${horizontal()?.before ?? 0}px`,
              "right": `-${horizontal()?.after ?? 0}px`,
              "mask-image": horizontal()?.mask,
            }}
          >
            <div
              ref={setTrack}
              class={`board-nav-track board-nav-row relative isolate flex h-full w-max items-center ${stripMotion}`}
              style={{
                left: `calc(${horizontal()?.before ?? 0}px - ${start()}px)`,
                transform: `translateX(${-(horizontal()?.offset ?? 0)}px)`,
              }}
            >
              <PillGroupIndicator />
              <For each={row()} keyed={board => board.id}>
                {(board, index) => (
                  <BoardNavItem
                    data-board-tab={board().id}
                    data-keyboard-target={keyboardTarget() === board().id && index() === currentIndex() ? "" : undefined}
                    name={board().name}
                    active={index() === activeIndex()}
                    editable={!expanded() && index() === currentIndex()}
                    class={`mx-1 min-w-14 touch-none px-3 transition-colors motion-safe:enabled:active:not-aria-[haspopup]:scale-100 ${expanded() ? "focus-visible:ring-0" : ""}`}
                    labelClass="max-w-36 sm:max-w-44"
                    aria-current={!expanded() && index() === currentIndex() ? "page" : undefined}
                    aria-hidden={index() === currentIndex() ? undefined : "true"}
                    tabindex={index() === currentIndex() ? 0 : -1}
                    data-selected={index() === activeIndex() ? "" : undefined}
                    title={expanded() ? undefined : i18n.t("editBoard")}
                  />
                )}
              </For>
            </div>
          </div>
          <Show when={column()} keyed>
            {({ first, width, rowHeight }) => {
              const rows = createMemo(() => rotateBoards(row(), first))
              const selectedRow = createMemo(() => {
                const count = rows().length
                return count ? ((preview()?.index ?? currentIndex()) - first + count) % count : 0
              })
              return (
                <div
                  aria-hidden="true"
                  class="board-nav-column pointer-events-none absolute left-1/2 z-30 -translate-x-1/2 overflow-clip rounded-[1.25rem] bg-background shadow-lg"
                  style={{
                    "width": `${width}px`,
                    "--column-top": `-${preview()?.before ?? 0}px`,
                    "--column-bottom": `-${preview()?.after ?? 0}px`,
                    "mask-image": preview()?.mask,
                  }}
                >
                  <div
                    class={`board-nav-track relative isolate flex flex-col ${stripMotion}`}
                    style={{ transform: `translateY(-${preview()?.offset ?? selectedRow() * rowHeight}px)` }}
                  >
                    <PillGroupIndicator orientation="vertical" />
                    <For each={rows()} keyed={board => board.id}>
                      {(board, index) => (
                        <span
                          data-selected={index() === selectedRow() ? "" : undefined}
                          class={pillGroupItemClassName({ active: index() === selectedRow(), class: "m-1 h-8 shrink-0 px-2" })}
                        >
                          <span class="truncate">{board().name}</span>
                        </span>
                      )}
                    </For>
                  </div>
                </div>
              )
            }}
          </Show>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger class={buttonClassName({ variant: "ghost", size: "icon", class: "relative size-8 shrink-0 text-muted-foreground enabled:hover:bg-foreground/5" })} type="button" disabled={isImporting()} aria-label={i18n.t("createBoard")} title={i18n.t("createBoard")}>
            {isImporting() ? <PhCircleDashed class="animate-spin" /> : <PhPlusCircle />}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" class="w-60">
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
      {dialogTarget() && (<BoardDialog boards={boards()} currentBoardId={currentBoardId()} target={dialogTarget()!} onClose={() => setDialogTarget(null)} onCreate={handleCreate} onDelete={handleDelete} onUpdate={updateBoard} />)}
    </>
  )
}
