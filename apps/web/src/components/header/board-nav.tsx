import type { BoardDeleteAction, BoardDialogTarget } from "@/components/board-dialog"
import type { HeaderNotification } from "@/components/header/notification"
import type { BoardCreateInput, BoardLayer } from "@/lib/board"
import { buttonClassName } from "@newsnext/ui/components/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@newsnext/ui/components/dropdown-menu"
import { PillGroup, PillGroupIndicator } from "@newsnext/ui/components/pill-group"
import { useNavigate, useParams, useSearch } from "@tanstack/solid-router"
import { createEffect, createMemo, createSignal, For } from "solid-js"
import { BoardDialog } from "@/components/board-dialog"
import { PhCircleDashed, PhFileArrowUp, PhPlusCircle } from "@/components/icons/ph"
import { useHotkeys } from "@/hooks/use-hotkeys"
import { useI18n } from "@/hooks/use-i18n"
import { getAdjacentBoardId } from "@/lib/board"
import { boards as storeBoards, createBoard as storeCreateBoard, createBoardFromOpml as storeCreateBoardFromOpml, deleteBoard as storeDeleteBoard, updateBoard as storeUpdateBoard } from "@/store/board"
import { currentBoardId as storeCurrentBoardId } from "@/store/settings"
import { BoardNavItem } from "./board-nav-item"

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
  const boards = storeBoards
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
  createEffect(() => [currentBoardId()] as const, ([_currentBoardId]) => {
    document.querySelector<HTMLElement>("[data-board-tab][aria-current=\"page\"]")?.scrollIntoView({
      behavior: "instant",
      block: "nearest",
      inline: "center",
    })
  })
  function openBoard(boardId: string): void {
    const layer = routeSearch().layer
    if (layer) {
      boardLayers.set(currentBoardId(), layer)
    } else {
      boardLayers.delete(currentBoardId())
    }
    void navigate({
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
      <PillGroup indicator={false} class="max-w-[min(70vw,28rem)] min-w-0 overflow-hidden">
        <div class="relative isolate -m-1 flex min-w-0 items-center gap-1 overflow-x-auto p-1 scrollbar-hidden">
          <PillGroupIndicator />
          <For each={boards()} keyed={value => value.id}>
            {(board) => {
              const isActive = createMemo(() => currentBoardId() === board().id)
              return (
                <BoardNavItem
                  data-board-tab=""
                  name={board().name}
                  active={isActive()}
                  editable={isActive()}
                  onClick={() => {
                    if (isActive()) {
                      setDialogTarget({ mode: "edit", boardId: board().id })
                      return
                    }
                    openBoard(board().id)
                  }}
                  aria-current={isActive() ? "page" : undefined}
                  title={isActive() ? i18n.t("editBoard") : undefined}
                />
              )
            }}
          </For>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger class={buttonClassName({ variant: "ghost", size: "icon", class: "size-8 shrink-0 text-muted-foreground enabled:hover:bg-foreground/5" })} type="button" disabled={isImporting()} aria-label={i18n.t("createBoard")} title={i18n.t("createBoard")}>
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
      </PillGroup>
      {dialogTarget() && (<BoardDialog boards={boards()} currentBoardId={currentBoardId()} target={dialogTarget()!} onClose={() => setDialogTarget(null)} onCreate={handleCreate} onDelete={handleDelete} onUpdate={updateBoard} />)}
    </>
  )
}
