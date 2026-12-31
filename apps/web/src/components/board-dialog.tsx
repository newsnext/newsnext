import type { BoardDeleteInput } from "@newsnext/sdk/models"
import type { Color } from "@newsnext/shared/theme"
import type { Board, BoardLayer } from "@/lib/board"
import { COLORS } from "@newsnext/shared/theme"
import { Button } from "@newsnext/ui/components/button"
import { Card, CardContent } from "@newsnext/ui/components/card"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@newsnext/ui/components/dialog"
import { PhCheck, PhTrash } from "@newsnext/ui/components/icons"
import { Input } from "@newsnext/ui/components/input"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@newsnext/ui/components/input-group"
import { RadioGroup, RadioGroupItem } from "@newsnext/ui/components/radio-group"
import { Select, SelectContent, SelectTrigger, SelectValue } from "@newsnext/ui/components/select"
import { Switch } from "@newsnext/ui/components/switch"
import { ThemeIcon } from "@newsnext/ui/components/theme-icon"
import { overlayScrollbarsRef } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo, createSignal, untrack } from "solid-js"
import { ConfirmDestructiveButton } from "@/components/common/confirm-destructive-button"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useI18n } from "@/hooks/use-i18n"
import { actions } from "@/lib/actions"
import { DEFAULT_BOARD_COLOR, DEFAULT_BOARD_LAYER } from "@/lib/board"

export interface BoardDialogTarget {
  mode: "create" | "edit"
  sourceBoardId: string
}
interface BoardDialogProps {
  boards: Board[]
  target: BoardDialogTarget
  onClose: () => void
  onCreated: (boardId: string) => void
  onDeleted: (destinationId: string) => Promise<void>
}

export function BoardDialog(props: BoardDialogProps) {
  const i18n = useI18n()
  const { mode, sourceBoardId } = untrack(() => props.target)
  const editing = mode === "edit"
  const board = createMemo(() => props.boards.find(item => item.id === sourceBoardId))
  const targets = createMemo(() => props.boards.filter(item => item.id !== sourceBoardId))
  // Refreshes can replace Board objects while the user edits the draft.
  const initial = untrack(board)
  const collection = editing ? initial?.autoCollection : undefined
  const savedInterval = collection?.intervalMs ?? 600_000
  const [name, setName] = createSignal(editing ? initial?.name ?? "" : "")
  const [color, setColor] = createSignal<Color>(initial?.color ?? DEFAULT_BOARD_COLOR)
  const [layer, setLayer] = createSignal<BoardLayer>(initial?.layer ?? DEFAULT_BOARD_LAYER)
  const [enabled, setEnabled] = createSignal(collection?.enabled ?? true)
  const [minutes, setMinutes] = createSignal(String(savedInterval / 60_000))
  const intervalMs = createMemo(() => {
    const value = Number(minutes()) * 60_000
    return Number.isInteger(value) && value >= 60_000 && value <= 86_400_000 ? value : undefined
  })
  const invalidInterval = () => enabled() && intervalMs() === undefined
  const canSave = () => (!editing || !!board()) && !!name().trim() && !invalidInterval()
  const [showRemoval, setShowRemoval] = createSignal(false)
  const removing = () => showRemoval() && !!board()
  let dialog: HTMLElement | undefined
  const action = useAsyncAction(() => i18n.t("saveBoardFailed"))
  function changeStep(showDelete: boolean) {
    action.resetError()
    setShowRemoval(showDelete)
    dialog?.focus()
  }
  async function save(event: SubmitEvent) {
    event.preventDefault()
    if (removing() || !canSave()) return
    const draft = {
      name: name().trim(),
      color: color(),
      layer: layer(),
      autoCollection: { enabled: enabled(), intervalMs: intervalMs() ?? savedInterval },
    }
    const saved = await action.run(async () => {
      if (editing) {
        await actions.board.update({ boardId: sourceBoardId, ...draft })
      } else {
        const { id: boardId } = await actions.board.create(draft)
        props.onCreated(boardId)
      }
    })
    if (saved) props.onClose()
  }
  async function remove(input: BoardDeleteInput) {
    const destinationId = input.targetBoardId ?? targets()[0]?.id
    if (!destinationId) return
    const removed = await action.run(async () => {
      await actions.board.delete(input)
      await props.onDeleted(destinationId)
    }, i18n.t("deleteBoardFailed"))
    if (removed) props.onClose()
  }
  return (
    <Dialog
      open
      dismissible={!action.isPending}
      onOpenChange={(open) => {
        if (open) return
        if (removing()) changeStep(false)
        else props.onClose()
      }}
    >
      <DialogContent
        ref={(element) => {
          dialog = element
        }}
        initialFocus={editing ? "content" : "auto"}
        class="w-112"
        surfaceClassName={cn(removing() ? board()?.color : color(), "min-h-0 p-0 [--primary:var(--color-theme-500)] [--ring:var(--color-theme-400)]")}
      >
        <form class="flex max-h-[min(90dvh,640px)] min-w-0 flex-col" onSubmit={save}>
          <DialogHeader class="shrink-0 px-4 pt-5 pb-3 xs:px-5">
            <DialogTitle class="text-lg font-semibold">{i18n.t(removing() ? "deleteBoard" : editing ? "editBoard" : "createBoard")}</DialogTitle>
          </DialogHeader>
          {removing()
            ? (
                <BoardRemoval
                  board={board()!}
                  targets={targets()}
                  pending={action.isPending}
                  error={action.error}
                  onBack={() => changeStep(false)}
                  onDelete={remove}
                />
              )
            : (
                <>
                  <div ref={overlayScrollbarsRef()} class="min-h-0 overflow-y-auto px-4 py-1 xs:px-5">
                    <fieldset disabled={action.isPending} class="grid min-w-0 gap-4">
                      <div class="grid min-w-0 gap-3">
                        <div class="flex items-center gap-3">
                          <ThemeIcon color={color()} class="size-11 shrink-0" />
                          <Input
                            id="board-name"
                            autofocus={!editing}
                            aria-label={i18n.t("boardName")}
                            placeholder={i18n.t("boardName")}
                            value={name()}
                            onValueChange={setName}
                            class="h-11 flex-1 bg-foreground/7 font-medium md:text-base"
                          />
                        </div>
                        <BoardPalette value={color()} onValueChange={setColor} />
                      </div>
                      <Card variant="subtle">
                        <CardContent class="divide-y divide-foreground/8 px-3 py-0!">
                          <div class="flex min-h-14 items-center justify-between gap-3">
                            <span>{i18n.t("defaultLayer")}</span>
                            <RadioGroup<BoardLayer> variant="segmented" aria-label={i18n.t("defaultLayer")} value={layer()} onValueChange={setLayer}>
                              <RadioGroupItem value="now">Now</RadioGroupItem>
                              <RadioGroupItem value="next">Next</RadioGroupItem>
                            </RadioGroup>
                          </div>
                          <div class="flex min-h-14 items-center justify-between gap-2 py-2">
                            <label for="board-auto-collection" class="text-balance">{i18n.t("boardAutoCollection")}</label>
                            <div class="ml-auto flex items-center gap-4">
                              {enabled() && (
                                <InputGroup class="h-8 w-24 min-w-[6.25em] xs:w-26">
                                  <InputGroupInput
                                    id="board-collection-interval"
                                    type="number"
                                    min={1}
                                    max={1440}
                                    step="any"
                                    class="px-2 text-right tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                                    aria-invalid={invalidInterval() ? "true" : undefined}
                                    aria-describedby={invalidInterval() ? "board-interval-error" : undefined}
                                    aria-label={i18n.t("boardCollectionInterval")}
                                    value={minutes()}
                                    onValueChange={setMinutes}
                                  />
                                  <InputGroupAddon align="inline-end" class="pr-2 text-xs">{i18n.t("minuteUnit")}</InputGroupAddon>
                                </InputGroup>
                              )}
                              <Switch id="board-auto-collection" checked={enabled()} onCheckedChange={setEnabled} aria-label={i18n.t("boardAutoCollection")} />
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                      {invalidInterval() && <p id="board-interval-error" role="alert" class="text-sm text-destructive">{i18n.t("invalidBoardInterval")}</p>}
                    </fieldset>
                    {action.error && <p role="alert" class="mt-2 text-sm text-destructive">{action.error}</p>}
                  </div>
                  <DialogFooter class="flex-row items-center px-4 pt-3 pb-5 xs:px-5">
                    {editing && (
                      <Button
                        type="button"
                        variant="ghost"
                        class="-ml-2 gap-1 px-2 text-muted-foreground enabled:hover:bg-destructive/10 enabled:hover:text-destructive disabled:opacity-45 max-xs:size-9 max-xs:px-0"
                        disabled={action.isPending || !board() || !targets().length}
                        title={!targets().length ? i18n.t("keepOneBoard") : i18n.t("deleteBoard")}
                        onClick={() => changeStep(true)}
                      >
                        <PhTrash />
                        <span class="max-xs:sr-only">{i18n.t("deleteBoard")}</span>
                      </Button>
                    )}
                    <Button type="button" variant="ghost" class="ml-auto hover:bg-foreground/5" disabled={action.isPending} onClick={props.onClose}>{i18n.t("cancel")}</Button>
                    <Button type="submit" class="min-w-20 disabled:opacity-45" disabled={!canSave() || action.isPending}>
                      {action.isPending ? i18n.t("saving") : i18n.t(editing ? "save" : "create")}
                    </Button>
                  </DialogFooter>
                </>
              )}
        </form>
      </DialogContent>
    </Dialog>
  )
}

function BoardPalette(props: { value: Color, onValueChange: (color: Color) => void }) {
  const i18n = useI18n()
  return (
    <RadioGroup<Color>
      variant="icon"
      class="mx-auto max-w-72 grid-cols-6 place-items-center gap-x-0 gap-y-2 xs:max-w-none xs:grid-cols-12"
      aria-label={i18n.t("boardColor")}
      value={props.value}
      onValueChange={props.onValueChange}
    >
      {COLORS.map(tone => (
        <RadioGroupItem value={tone} class={cn(tone, "group/swatch size-8")} aria-label={tone} title={tone}>
          <span class="flex size-5 items-center justify-center rounded-full bg-theme-500 text-white motion-safe:transition-transform motion-safe:group-hover/swatch:scale-110 group-data-checked/swatch:ring-2 group-data-checked/swatch:ring-theme-500 group-data-checked/swatch:ring-offset-2 group-data-checked/swatch:ring-offset-background">
            {props.value === tone && <PhCheck class="size-4" />}
          </span>
        </RadioGroupItem>
      ))}
    </RadioGroup>
  )
}

function BoardRemoval(props: {
  board: Board
  targets: Board[]
  pending: boolean
  error?: string
  onBack: () => void
  onDelete: (input: BoardDeleteInput) => Promise<void>
}) {
  const i18n = useI18n()
  const [targetId, setTargetId] = createSignal(untrack(() => props.targets[0]?.id ?? ""))
  const destination = () => props.targets.find(item => item.id === targetId())
  const cards = () => props.board.nowLayer.liveCards.length
  const widgets = () => props.board.nextLayer.liveWidgets.length
  const hasContent = () => cards() + widgets() > 0
  const [mode, setMode] = createSignal<"transfer" | "delete">("transfer")
  const transfer = () => hasContent() && mode() === "transfer"
  return (
    <>
      <div ref={overlayScrollbarsRef()} class="grid min-h-0 grid-cols-1 gap-4 overflow-y-auto px-4 py-1 xs:px-5">
        <div class="flex items-center gap-3">
          <ThemeIcon color={props.board.color} class="size-11 shrink-0" />
          <div class="min-w-0">
            <p class="truncate font-semibold" title={props.board.name}>{props.board.name}</p>
            <p class="text-xs text-muted-foreground">{i18n.t("boardContents", { cards: cards(), widgets: widgets() })}</p>
          </div>
        </div>
        {hasContent() && (
          <Card variant="subtle">
            <CardContent class="px-3 py-0!">
              <RadioGroup aria-label={i18n.t("deleteBoard")} value={mode()} disabled={props.pending} onValueChange={setMode} class="grid-cols-1 gap-0 divide-y divide-foreground/8">
                <div class="flex min-h-14 flex-wrap items-center gap-x-2 py-2">
                  <label class="flex min-h-9 grow items-center gap-3">
                    <RadioGroupItem value="transfer" aria-label={i18n.t("transferBoardContent")} />
                    {i18n.t("transferBoardContent")}
                  </label>
                  <Select
                    value={targetId()}
                    disabled={!transfer() || props.pending}
                    onValueChange={setTargetId}
                    options={props.targets.map(item => ({ value: item.id, label: item.name, title: item.name }))}
                  >
                    <SelectTrigger class="w-40 max-w-full max-xs:ml-7 max-xs:w-full" aria-label={i18n.t("destinationBoard")}>
                      <SelectValue class="min-w-0"><span class="truncate" title={destination()?.name}>{destination()?.name}</span></SelectValue>
                    </SelectTrigger>
                    <SelectContent />
                  </Select>
                </div>
                <label class="flex min-h-14 items-center gap-3">
                  <RadioGroupItem value="delete" aria-label={i18n.t("deleteBoardContent")} />
                  {i18n.t("deleteBoardContent")}
                </label>
              </RadioGroup>
            </CardContent>
          </Card>
        )}
        {props.error && <p role="alert" class="text-sm text-destructive">{props.error}</p>}
      </div>
      <DialogFooter class="flex-row flex-wrap justify-end px-4 max-xs:gap-1 max-xs:[&>button]:px-2 pt-3 pb-5 xs:px-5">
        <Button type="button" variant="ghost" disabled={props.pending} onClick={props.onBack}>{i18n.t("cancel")}</Button>
        <ConfirmDestructiveButton
          type="button"
          disabled={!props.targets.length || (transfer() && !destination())}
          label={i18n.t(transfer() ? "transferContentsAndDeleteBoard" : "deleteBoard")}
          confirmLabel={i18n.t("confirmDelete")}
          pending={props.pending}
          pendingLabel={i18n.t(transfer() ? "transferring" : "deleting")}
          onConfirm={() => props.onDelete(transfer()
            ? { boardId: props.board.id, targetBoardId: targetId() }
            : { boardId: props.board.id, deleteContents: true })}
        />
      </DialogFooter>
    </>
  )
}
