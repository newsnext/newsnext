import type { BoardDeleteAction, BoardDialogTarget } from "@/components/board-dialog"
import type { HeaderNotification } from "@/components/header/notification"
import type { BoardCreateInput, BoardLayer } from "@/lib/board"
import { Button } from "@newsnext/ui/components/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@newsnext/ui/components/dropdown-menu"
import { PillGroup, PillGroupIndicator, pillGroupItemClassName } from "@newsnext/ui/components/pill-group"
import { cn } from "@newsnext/ui/lib/utils"
import { useNavigate, useParams, useSearch } from "@tanstack/solid-router"
import { createEffect, createMemo, createSignal, For } from "solid-js"
import { BoardDialog } from "@/components/board-dialog"
import { PhCircleDashed, PhFileArrowUp, PhPlusCircle } from "@/components/icons/ph"
import { useHotkeys } from "@/hooks/use-hotkeys"
import { useI18n } from "@/hooks/use-i18n"
import { getAdjacentBoardId } from "@/lib/board"
import { boards as storeBoards, createBoard as storeCreateBoard, createBoardFromOpml as storeCreateBoardFromOpml, deleteBoard as storeDeleteBoard, updateBoard as storeUpdateBoard } from "@/store/board"
import { currentBoardId as storeCurrentBoardId } from "@/store/settings"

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
  const boardLayersRef = { current: {} as Record<string, BoardLayer> | null }
  const opmlInputRef = { current: null as HTMLInputElement | null }
  createEffect(() => [currentBoardId()] as const, ([_currentBoardId]) => {
    document.querySelector<HTMLElement>("[data-board-tab][aria-current=\"page\"]")?.scrollIntoView({
      behavior: "instant",
      block: "nearest",
      inline: "center",
    })
  })
  function openBoard(boardId: string): void {
    if (routeSearch().layer) {
      boardLayersRef.current![currentBoardId()] = routeSearch().layer!
    } else {
      delete boardLayersRef.current![currentBoardId()]
    }
    void navigate({
      to: "/board/$boardId",
      params: { boardId },
      search: { layer: boardLayersRef.current![boardId] },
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
              const isEditable = createMemo(() => isActive())
              return (
                <Button
                  data-board-tab=""
                  type="button"
                  variant="transparent"
                  size="sm"
                  onPointerEnter={event => event.currentTarget.toggleAttribute("data-editable", isEditable())}
                  onPointerLeave={event => event.currentTarget.removeAttribute("data-editable")}
                  onClick={() => {
                    if (isEditable()) {
                      setDialogTarget({ mode: "edit", boardId: board().id })
                      return
                    }
                    if (isActive()) {
                      return
                    }
                    openBoard(board().id)
                  }}
                  class={cn(pillGroupItemClassName({ active: isActive() }), "group/board-tab h-auto shrink-0 focus-visible:ring-[3px] focus-visible:ring-ring/50")}
                  aria-current={isActive() ? "page" : undefined}
                  title={isEditable() ? i18n.t("editBoard") : undefined}
                >
                  <span class="relative z-10 block max-w-8 truncate sm:max-w-16" title={board().name}>
                    {board().name}
                  </span>
                  {isEditable() && (
                    <span aria-hidden="true" class="absolute bottom-1 left-1/2 z-10 flex -translate-x-1/2 gap-[2px] opacity-0 group-data-[editable]/board-tab:opacity-80">
                      <span class="size-[3px] rounded-full bg-current" />
                      <span class="size-[3px] rounded-full bg-current" />
                      <span class="size-[3px] rounded-full bg-current" />
                    </span>
                  )}
                </Button>
              )
            }}
          </For>
        </div>
        <DropdownMenu placement="bottom-end">
          <DropdownMenuTrigger as={Button} type="button" variant="ghost" size="icon-sm" disabled={isImporting()} class="shrink-0 text-muted-foreground enabled:hover:bg-foreground/5" aria-label={i18n.t("createBoard")} title={i18n.t("createBoard")}>
            {isImporting() ? <PhCircleDashed class="animate-spin" /> : <PhPlusCircle />}
          </DropdownMenuTrigger>
          <DropdownMenuContent class="w-60">
            <DropdownMenuItem onClick={() => setDialogTarget({ mode: "create" })}>
              <PhPlusCircle />
              {i18n.t("createBoard")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => opmlInputRef.current?.click()}>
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
