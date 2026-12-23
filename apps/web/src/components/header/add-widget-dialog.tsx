import type { BoardPlacement } from "./board-placement"
import type { LocalWidgetManifest } from "@/components/next-layer/catalog/widget-manifest"
import type { Board } from "@/lib/board"
import { Button } from "@newsnext/ui/components/button"
import { isMobileSearch } from "@newsnext/ui/components/command"
import { ContentDialogContent, Dialog, DialogDescription, DialogTitle } from "@newsnext/ui/components/dialog"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@newsnext/ui/components/input-group"
import { overlayScrollbarsRef } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo, createSignal, For, onSettled } from "solid-js"
import { PhCircleDashed, PhMagnifyingGlass, PhPlus } from "@/components/icons/ph"
import { useWidgetDefinitions } from "@/components/next-layer/catalog/use-widget-definitions"
import { clampWidgetWidth, getWidgetSlotFrame, WIDGET_COLUMN_WIDTH, WIDGET_GAP, WIDGET_ROW_HEIGHT } from "@/components/next-layer/grid/widget-layout"
import { LiveWidgetCard } from "@/components/next-layer/live-widget-grid"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useI18n } from "@/hooks/use-i18n"
import { actions } from "@/lib/actions"

// Use the Board's half-card units at a common scale. On phones each preview fits its own row.
function galleryLayout(width: number) {
  const columns = Math.min(4, Math.max(1, Math.floor(width / 264))) * 2
  const scale = Math.min(1, width / (columns * WIDGET_COLUMN_WIDTH - WIDGET_GAP))
  return { columns, scale, width }
}

function WidgetTile(props: {
  widget: LocalWidgetManifest
  board: Board
  gallery: ReturnType<typeof galleryLayout>
  active: boolean
  disabled: boolean
  adding: boolean
  onAdd: (preview: HTMLElement | null) => void
}) {
  const i18n = useI18n()
  const preview = { current: null as HTMLDivElement | null }
  const layout = createMemo(() => ({ width: clampWidgetWidth(props.widget.width), height: Math.min(3, props.widget.height) }))
  const size = createMemo(() => getWidgetSlotFrame({ w: layout().width, h: layout().height }))
  const scale = () => props.gallery.columns === 2 ? Math.min(1, props.gallery.width / size().width) : props.gallery.scale
  return (
    <div
      class="relative isolate scroll-my-4 curve-shell"
      style={{
        "grid-column": `span ${Math.min(layout().width, props.gallery.columns)}`,
        "grid-row": props.gallery.columns === 2 ? undefined : `span ${layout().height}`,
        "width": `${size().width * scale()}px`,
        "height": `${size().height * scale()}px`,
        "--curve-radius": `calc(var(--radius-shell) * ${scale()})`,
      }}
    >
      <div
        ref={(element) => {
          preview.current = element
        }}
        inert
        aria-hidden="true"
        class="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div class="origin-top-left" style={{ width: `${size().width}px`, height: `${size().height}px`, transform: `scale(${scale()})` }}>
          <LiveWidgetCard
            widget={props.widget}
            boardId={props.board.id}
            cards={props.board.nowLayer.liveCards}
            layout={layout()}
            visibilityRef={preview}
            active={props.active}
          />
        </div>
      </div>
      <button
        type="button"
        value={props.widget.id}
        aria-label={i18n.t("addWidget", { widget: props.widget.title })}
        aria-busy={props.adding ? "true" : "false"}
        disabled={props.disabled}
        onClick={() => props.onAdd(preview.current)}
        class="group/add absolute inset-0 size-full cursor-default curve-inherit outline-offset-3 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-theme-400"
      >
        <span
          class={cn(
            "absolute -top-2 -right-2 grid size-6 place-items-center rounded-full bg-green-500 text-white shadow-sm transition-[opacity,scale] duration-150 motion-reduce:transition-none",
            !props.adding && "scale-90 opacity-0",
            !props.disabled && "group-hover/add:scale-100 group-hover/add:opacity-100 group-focus-visible/add:scale-100 group-focus-visible/add:opacity-100",
          )}
        >
          {props.adding ? <PhCircleDashed class="size-4 motion-safe:animate-spin" /> : <PhPlus class="size-4" />}
        </span>
      </button>
    </div>
  )
}

export function AddWidgetDialog(props: {
  board: Board
  onClose: () => void
  onCreated: (placement: BoardPlacement) => Promise<void>
}) {
  const i18n = useI18n()
  const catalog = useWidgetDefinitions()
  const create = useAsyncAction(() => i18n.t("createLiveWidgetFailed"))
  const mobile = isMobileSearch()
  const [query, setQuery] = createSignal("")
  const [addingId, setAddingId] = createSignal<string>()
  const matches = createMemo(() => {
    const text = query().trim().toLowerCase()
    if (!text) return catalog.widgets
    return catalog.widgets.filter(widget => widget.title.toLowerCase().includes(text) || widget.id.toLowerCase().includes(text))
  })
  const [width, setWidth] = createSignal(400)
  const gallery = createMemo(() => galleryLayout(width()))
  let grid!: HTMLDivElement
  let scroller!: HTMLDivElement
  const scrollRef = overlayScrollbarsRef()
  onSettled(() => {
    const measure = () => {
      if (grid.clientWidth) setWidth(grid.clientWidth)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(grid)
    return () => observer.disconnect()
  })

  async function add(widget: LocalWidgetManifest, preview: HTMLElement | null) {
    if (catalog.error) return
    const boardId = props.board.id
    const size = { width: widget.width, height: widget.height }
    await create.run(async () => {
      setAddingId(widget.id)
      const { liveWidgetId } = await actions.liveWidget.create({ boardId, widgetId: widget.id, size })
      await props.onCreated({ boardId, layer: "next", id: liveWidgetId, preview })
    })
  }

  return (
    <Dialog open onOpenChange={open => !open && !create.isPending && props.onClose()}>
      <ContentDialogContent initialFocus={mobile ? "content" : "auto"} class="h-[min(82dvh,49rem)] w-[calc(100%-2rem)] sm:max-w-[75rem] max-sm:h-[calc(100dvh-2rem)]" surfaceClassName="min-h-0 p-0 grid-cols-1 grid-rows-[auto_minmax(0,1fr)]">
        <DialogTitle class="sr-only">{i18n.t("createLiveWidget")}</DialogTitle>
        <div class="min-w-0 p-(--inset-reading) pb-0">
          <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <InputGroup class="sm:max-w-xs sm:flex-1">
              <InputGroupAddon><PhMagnifyingGlass /></InputGroupAddon>
              <InputGroupInput
                type="search"
                autofocus={!mobile}
                aria-label={i18n.t("searchWidgets")}
                placeholder={i18n.t("searchWidgets")}
                disabled={create.isPending}
                onInput={(event) => {
                  setQuery(event.currentTarget.value)
                  create.resetError()
                  scroller.scrollTop = 0
                }}
              />
            </InputGroup>
            <DialogDescription class="truncate px-1 text-[13px] sm:max-w-1/2">{i18n.t("addWidgetToBoard", { board: props.board.name })}</DialogDescription>
          </div>
          {create.error && <p role="alert" class="mt-2 text-sm text-destructive">{create.error}</p>}
          {!catalog.isLoading && catalog.error && (
            <div role="alert" class="mt-2 flex items-center gap-2 text-sm">
              {catalog.error}
              <Button size="sm" onClick={() => void catalog.refetch()}>{i18n.t("retry")}</Button>
            </div>
          )}
        </div>
        <div
          ref={[scrollRef, (element) => {
            scroller = element
          }]}
          class="min-h-0 min-w-0 overflow-y-auto overscroll-contain p-(--inset-reading)"
        >
          <div
            ref={grid}
            role="group"
            aria-label={i18n.t("widgetPreview")}
            class="grid grid-flow-row-dense justify-items-center"
            style={{
              "grid-template-columns": `repeat(${gallery().columns}, minmax(0, 1fr))`,
              "grid-auto-rows": gallery().columns === 2 ? "auto" : `${(WIDGET_ROW_HEIGHT - WIDGET_GAP) * gallery().scale}px`,
              "gap": `${WIDGET_GAP * gallery().scale}px`,
            }}
          >
            <For each={matches()} keyed={widget => widget.id}>
              {widget => (
                <WidgetTile
                  widget={widget()}
                  board={props.board}
                  gallery={gallery()}
                  active={catalog.connected}
                  disabled={create.isPending || !!catalog.error}
                  adding={create.isPending && addingId() === widget().id}
                  onAdd={preview => void add(widget(), preview)}
                />
              )}
            </For>
          </div>
          {catalog.isLoading
            ? <PhCircleDashed class="mx-auto my-8 size-5 animate-spin" />
            : !catalog.error && !matches().length && (
                <p class="grid h-full place-items-center px-6 text-center text-sm text-muted-foreground">
                  {i18n.t(catalog.widgets.length ? "noWidgetsFound" : "noWidgetsAvailable")}
                </p>
              )}
        </div>
      </ContentDialogContent>
    </Dialog>
  )
}
