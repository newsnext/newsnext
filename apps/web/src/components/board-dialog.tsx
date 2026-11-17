import type { Color } from "@newsnext/shared/theme"
import type { Board, BoardCreateInput, BoardLayer } from "@/lib/board"
import { Button } from "@newsnext/ui/components/button"
import { ContentDialogContent, Dialog, DialogFooter, DialogHeader, DialogTitle } from "@newsnext/ui/components/dialog"
import { Input } from "@newsnext/ui/components/input"
import { PillGroup, pillGroupItemClassName } from "@newsnext/ui/components/pill-group"
import { Select, SelectContent, SelectTrigger, SelectValue } from "@newsnext/ui/components/select"
import { SquircleBox } from "@newsnext/ui/components/squircle"
import { Switch } from "@newsnext/ui/components/switch"
import { ThemeSelector } from "@newsnext/ui/components/theme-selector"
import { overlayScrollbarsRef } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo, createSignal } from "solid-js"
import { ConfigSection } from "@/components/common/config-section"
import { ConfirmDestructiveButton } from "@/components/common/confirm-destructive-button"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useI18n } from "@/hooks/use-i18n"
import { DEFAULT_BOARD_COLOR, DEFAULT_BOARD_LAYER } from "@/lib/board"

export type BoardDialogTarget = {
  mode: "create"
} | {
  mode: "edit"
  boardId: string
}
export type BoardDeleteAction = {
  mode: "delete"
} | {
  mode: "transfer"
  targetBoardId: string
}
interface BoardDialogProps {
  boards: Board[]
  currentBoardId: string
  target: BoardDialogTarget
  onClose: () => void
  onCreate: (input: BoardCreateInput) => Promise<void> | void
  onDelete: (boardId: string, action: BoardDeleteAction) => Promise<void> | void
  onUpdate: (board: Board) => Promise<void> | void
}
export function BoardDialog(props: BoardDialogProps) {
  return <ConfigurableBoardDialog {...props} />
}
function ConfigurableBoardDialog(props: BoardDialogProps) {
  const i18n = useI18n()
  const isEditing = createMemo(() => props.target.mode === "edit")
  const boardId = createMemo(() => props.target.mode === "edit" ? props.target.boardId : undefined)
  const board = createMemo(() => boardId() ? props.boards.find(candidate => candidate.id === boardId()) : undefined)
  const currentBoard = createMemo(() => props.boards.find(candidate => candidate.id === props.currentBoardId))
  const initialColor = createMemo(() => board()
    ? board()!.color
    : currentBoard()
      ? currentBoard()!.color
      : DEFAULT_BOARD_COLOR)
  const [name, setName] = createSignal(() => board()?.name ?? "")
  const [color, setColor] = createSignal<Color>(initialColor)
  const [layer, setLayer] = createSignal<BoardLayer>(() => board()?.layer ?? currentBoard()?.layer ?? DEFAULT_BOARD_LAYER)
  const [autoCollectionEnabled, setAutoCollectionEnabled] = createSignal(() => board()?.autoCollection?.enabled ?? true)
  const [collectionIntervalMinutes, setCollectionIntervalMinutes] = createSignal(() => (board()?.autoCollection?.intervalMs ?? 600_000) / 60_000)
  const autoCollection = () => ({ enabled: autoCollectionEnabled(), intervalMs: collectionIntervalMinutes() * 60_000 })
  const transferBoards = createMemo(() => props.boards.filter(candidate => candidate.id !== boardId()))
  const [targetBoardId, setTargetBoardId] = createSignal(() => transferBoards()[0]?.id ?? "")
  const targetBoard = createMemo(() => transferBoards().find(candidate => candidate.id === targetBoardId()))
  const submission = useAsyncAction(() => i18n.t("saveBoardFailed"))
  const normalizedName = createMemo(() => name().trim())
  const canSubmit = createMemo(() => (!isEditing() || board() !== undefined)
    && normalizedName().length > 0
    && Number.isInteger(collectionIntervalMinutes() * 60_000) && collectionIntervalMinutes() >= 1 && collectionIntervalMinutes() <= 1440)
  const canDelete = createMemo(() => isEditing() && props.boards.length > 1)
  async function handleSubmit(event: (SubmitEvent & {
    currentTarget: HTMLFormElement
    target: Element
  })): Promise<void> {
    event.preventDefault()
    if (!canSubmit()) {
      return
    }
    if (isEditing()) {
      if (!board())
        return
      const succeeded = await submission.run(async () => {
        const nextBoard: Board = {
          ...board()!,
          autoCollection: autoCollection(),
          color: color(),
          layer: layer(),
          name: normalizedName(),
        }
        await props.onUpdate(nextBoard)
      })
      if (succeeded)
        props.onClose()
      return
    }
    const succeeded = await submission.run(async () => {
      await props.onCreate({
        autoCollection: autoCollection(),
        name: normalizedName(),
        color: color(),
        layer: layer(),
      })
    })
    if (succeeded)
      props.onClose()
  }
  async function handleDelete(action: BoardDeleteAction): Promise<void> {
    if (!boardId() || !canDelete()) {
      return
    }
    const succeeded = await submission.run(async () => {
      await props.onDelete(boardId()!, action)
    }, i18n.t("deleteBoardFailed"))
    if (succeeded)
      props.onClose()
  }
  return (
    <Dialog
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          props.onClose()
        }
      }}
    >
      <ContentDialogContent class="w-[calc(100%-2rem)] sm:max-w-130" surfaceClassName={cn(initialColor(), "min-h-0 gap-0 pr-0")}>
        <form class="grid size-full min-h-0 grid-rows-[auto_minmax(0,1fr)] overflow-hidden" onSubmit={handleSubmit}>
          <DialogHeader class="relative -mt-2.5 mr-2.5 h-12.5 justify-center px-2">
            <DialogTitle class="font-bold">
              {i18n.t(isEditing() ? "editBoard" : "createBoard")}
            </DialogTitle>
            <div class="absolute inset-y-0 right-1 flex items-center">
              <Button type="submit" size="sm" disabled={!canSubmit() || submission.isPending}>
                {submission.isPending ? i18n.t("saving") : i18n.t(isEditing() ? "saveChanges" : "createBoard")}
              </Button>
            </div>
          </DialogHeader>

          <SquircleBox radius="2xl" ref={overlayScrollbarsRef()} class="grid min-h-0 gap-6 overflow-y-auto p-6 pr-8.5">
            <ConfigSection variant="field" title={i18n.t("name")} for="board-name">
              <Input id="board-name" autofocus placeholder={isEditing() ? undefined : i18n.t("boardNamePlaceholder")} value={name()} onInput={event => setName(event.target.value)} />
            </ConfigSection>

            <ConfigSection variant="group" title={i18n.t("defaultLayer")}>
              <PillGroup>
                {(["now", "next"] as const).map(option => (
                  <button type="button" aria-pressed={layer() === option ? "true" : "false"} data-checked={layer() === option ? "" : undefined} class={pillGroupItemClassName({ active: layer() === option })} onClick={() => setLayer(option)}>
                    {option === "now" ? "Now" : "Next"}
                  </button>
                ))}
              </PillGroup>
            </ConfigSection>

            <ConfigSection title={i18n.t("boardAutoCollection")} titleAccessory={<Switch checked={autoCollectionEnabled()} onCheckedChange={setAutoCollectionEnabled} aria-label={i18n.t("boardAutoCollection")} />}>
              <label for="board-collection-interval" class="flex items-center justify-between gap-4 text-sm">
                <span>{i18n.t("boardCollectionInterval")}</span>
                <Input id="board-collection-interval" type="number" min={1} max={1440} step="any" class="w-24" disabled={!autoCollectionEnabled()} value={collectionIntervalMinutes()} onInput={event => setCollectionIntervalMinutes(event.target.valueAsNumber)} />
              </label>
            </ConfigSection>

            <ConfigSection variant="group" title={i18n.t("themeColor")}>
              <div class="h-28">
                <ThemeSelector value={color()} onValueChange={setColor} />
              </div>
            </ConfigSection>

            {isEditing() && (
              <DialogFooter class="sm:justify-start">
                <div class="flex flex-col items-start gap-2">
                  <ConfirmDestructiveButton type="button" disabled={submission.isPending || !canDelete()} title={!canDelete() ? i18n.t("keepOneBoard") : undefined} label={i18n.t("deleteBoardAndContents")} confirmLabel={i18n.t("confirmDelete")} pending={submission.isPending} pendingLabel={i18n.t("deleting")} onConfirm={() => handleDelete({ mode: "delete" })} />
                  <div class="flex items-center gap-2">
                    <ConfirmDestructiveButton type="button" disabled={submission.isPending || !canDelete() || !targetBoardId()} title={!canDelete() ? i18n.t("keepOneBoard") : undefined} label={i18n.t("transferContentsAndDeleteBoard")} confirmLabel={i18n.t("confirmTransfer")} pending={submission.isPending} pendingLabel={i18n.t("transferring")} onConfirm={() => handleDelete({ mode: "transfer", targetBoardId: targetBoardId() })} />
                    {transferBoards().length > 1 && (
                      <Select value={targetBoardId()} onValueChange={value => value && setTargetBoardId(value)} options={transferBoards().map(candidate => ({ value: candidate.id, label: <>{candidate.name}</> }))}>
                        <SelectTrigger class="w-36" aria-label={i18n.t("transferTargetBoard")}>
                          <SelectValue>{targetBoard()?.name}</SelectValue>
                        </SelectTrigger>
                        <SelectContent />
                      </Select>
                    )}
                  </div>
                </div>
              </DialogFooter>
            )}
            {submission.error && (<p role="alert" class="text-sm text-destructive">{submission.error}</p>)}
          </SquircleBox>
        </form>
      </ContentDialogContent>
    </Dialog>
  )
}
