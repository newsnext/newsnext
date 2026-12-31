import type { Accessor } from "solid-js"
import type { SortableWidgetNode } from "./grid/widget-layout"
import type { BoardSlotRef } from "@/components/board-view/board-item"
import type { BoardLayoutProps } from "@/components/board-view/layer-layout"
import type { LiveWidgetLayout } from "@/lib/board"
import { toLiveCard } from "@newsnext/application/application/index"
import { MIN_WIDGET_WIDTH } from "@newsnext/sdk/models"
import { createEffect, createMemo, deep, untrack } from "solid-js"
import { LayerViewport } from "@/components/board-view/layer-layout"
import { useI18n } from "@/hooks/use-i18n"
import { actions } from "@/lib/actions"
import { applicationData } from "@/store/board"
import { readWidgetAppearanceSnapshots, rememberWidgetAppearances } from "./catalog/widget-appearance"
import { useWidgetDefinitions } from "./catalog/use-widget-definitions"
import { SortableWidgetGrid } from "./grid/sortable-widget-grid"
import { clampWidgetWidth } from "./grid/widget-layout"
import { LiveWidgetCard, MissingWidgetCard } from "./live-widget-card"

export function NextLayer(props: BoardLayoutProps) {
  const i18n = useI18n()
  const catalog = useWidgetDefinitions()
  const editable = createMemo(() => props.entered && catalog.connected)
  const board = () => applicationData().boards[props.boardId]
  // Only Widgets with a Board dependency read the Now layer.
  const cards = createMemo(() => board()?.nowLayer.liveCards.flatMap((cardId) => {
    const card = applicationData().liveCards[cardId]
    return card ? [toLiveCard(props.boardId, cardId, card)] : []
  }) ?? [], { lazy: true })
  const appearanceSnapshots = createMemo(() => {
    void catalog.widgets
    return readWidgetAppearanceSnapshots()
  }, { lazy: true })
  createEffect(() => deep(catalog.widgets), (currentWidgets) => {
    // Snapshot appearance on every catalog update so a removed definition
    // can still render name/color with a reason instead of disappearing.
    if (currentWidgets.length === 0)
      return
    rememberWidgetAppearances(currentWidgets)
  })
  // Board order is preserved: a removed definition renders its snapshot
  // placeholder in place instead of disappearing or jumping to the end.
  const manifests = createMemo(() => new Map(catalog.widgets.map(widget => [widget.id, widget])))
  const nodes = createMemo<SortableWidgetNode[]>(() => board()?.nextLayer.liveWidgets.flatMap((id) => {
    const placement = applicationData().liveWidgets[id]
    if (!placement) return []
    const { widgetId, layout } = placement
    const manifest = manifests().get(widgetId)
    const minW = manifest ? clampWidgetWidth(manifest.minWidth) : MIN_WIDGET_WIDTH
    const minH = manifest?.minHeight ?? 1
    return [{
      id,
      w: Math.max(minW, clampWidgetWidth(layout.width)),
      h: Math.max(minH, layout.height),
      minW,
      minH,
    }]
  }) ?? [])
  const renderItem = (node: Accessor<SortableWidgetNode>, visibilityRef: BoardSlotRef) => {
    const displayLayout = createMemo<LiveWidgetLayout>((previous) => {
      const { w, h } = node()
      return previous?.width === w && previous.height === h ? previous : { width: w, height: h }
    })
    // Each slot has a fixed placement ID for the lifetime of this Board visit.
    const target = untrack(() => ({ kind: "widget" as const, boardId: props.boardId, id: node().id }))
    const placement = () => applicationData().liveWidgets[target.id]
    const widgetId = () => placement()?.widgetId
    const widget = createMemo(() => {
      const id = widgetId()
      return id ? manifests().get(id) : undefined
    })
    return (
      <>
        {widget()
          ? (
              <LiveWidgetCard
                widget={widget()!}
                target={target}
                browserConnectionId={placement()?.browserConnectionId}
                patch={placement()?.patch}
                cards={cards()}
                visibilityRef={visibilityRef}
                active={props.active && catalog.connected}
                sortable={editable()}
                connectionError={catalog.error}
                layout={displayLayout()}
              />
            )
          : widgetId() && <MissingWidgetCard target={target} widgetId={widgetId()!} snapshot={appearanceSnapshots()[widgetId()!]} />}
      </>
    )
  }
  const message = createMemo(() => {
    if (catalog.error && !catalog.widgets.length) return catalog.error
    if (!nodes().length) return i18n.t("noLocalWidgets")
  })
  return (
    <>
      <h1 class="sr-only">{i18n.t("nextLayerTitle")}</h1>
      <LayerViewport class="max-sm:px-5" pending={catalog.isLoading} message={message()} editable={editable()} onLayoutReady={props.onLayoutReady}>
        {viewport => (
          <SortableWidgetGrid
            viewport={viewport}
            nodes={nodes()}
            label={i18n.t("nextLayerWidgets")}
            onMove={(liveWidgetId, beforeId) => actions.liveWidget.reorder({ boardId: props.boardId, liveWidgetId, beforeId })}
            onResize={size => actions.liveWidget.resize({ boardId: props.boardId, ...size })}
            renderItem={renderItem}
          />
        )}
      </LayerViewport>
    </>
  )
}
