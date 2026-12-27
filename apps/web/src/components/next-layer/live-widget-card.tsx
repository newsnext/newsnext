import type { LiveCardsSelection, WidgetMetadata, WidgetPatch } from "@newsnext/sdk/models"
import type { JSX } from "@solidjs/web"
import type { BoardSlotRef } from "@/components/board-view/board-item"
import type { Board, LiveWidgetLayout } from "@/lib/board"
import type { BoardItemTarget } from "@/lib/board/board-item"
import type { WidgetAppearanceSnapshot } from "./catalog/widget-appearance"
import type { LocalWidgetManifest } from "./catalog/widget-manifest"
import { validateFeedParamValue } from "@newsnext/source-engine/params"
import { createMemo, createSignal, deep, onSettled, untrack } from "solid-js"
import { CardBackFace } from "@/components/card-shell/card-back-face"
import { CardFrontFace } from "@/components/card-shell/card-front-face"
import { CardFrame } from "@/components/card-shell/card-frame"
import { DeleteCardButton } from "@/components/card-shell/settings/delete-card-button"
import { FeedImageProvider } from "@/components/feed-image-provider"
import { FeedErrorState } from "@/components/live-card/card-feed-state"
import { CardNewsList } from "@/components/live-card/card-items"
import { useCardActivity } from "@/hooks/use-card-activity"
import { useI18n } from "@/hooks/use-i18n"
import { useSortable } from "@/hooks/use-sortable"
import { applicationData } from "@/store/board"
import { isLiveCardsSelection } from "./catalog/widget-manifest"
import { useWidgetData } from "./data/use-live-widget-data"
import { parseWidgetItems } from "./data/widget-items"
import { WidgetEditForm } from "./widget-edit-form"
import { WidgetFrame } from "./widget-frame"

export type PreviewQuery = Pick<ReturnType<typeof useWidgetData>, "data" | "error" | "isLoading" | "isFetching" | "refetch">

interface LiveWidgetCardProps {
  preview?: {
    sample?: PreviewQuery
    bind: (query: PreviewQuery) => void
    timing: (load: number, render: number) => void
  }
  widget: LocalWidgetManifest
  cards: Board["nowLayer"]["liveCards"]
  /** Only a saved placement owns storage, drag handles and an editable back. */
  target?: BoardItemTarget<"widget">
  browserConnectionId?: string
  patch?: WidgetPatch
  sortable?: boolean
  visibilityRef: BoardSlotRef
  active: boolean
  connectionError?: string
  layout: LiveWidgetLayout
}
export function LiveWidgetCard(frame: LiveWidgetCardProps) {
  const i18n = useI18n()
  // Grid slots are keyed by placement. The picker keys unplaced previews by definition.
  const target = untrack(() => frame.target)
  const metadata = () => frame.patch?.metadata
  const boardCardIds = createMemo(() => frame.widget.usesBoard ? frame.cards.map(card => card.cardId).sort() : [], { lazy: true })
  const [previewMetadata, setPreviewMetadata] = createSignal<WidgetMetadata | null>(null)
  const title = createMemo(() => metadata()?.title || frame.widget.title)
  const presentation = createMemo(() => metadata()?.presentation ?? frame.widget.view?.presentation)
  const displayMode = createMemo(() => {
    const mode = presentation()
    return mode === "auto" ? undefined : mode
  })
  const preview = createMemo(() => ({ ...metadata(), ...previewMetadata() }), { lazy: true })
  const color = createMemo(() => metadata()?.color ?? frame.widget.color)
  const sortable = target ? useSortable(() => frame.sortable ? target : undefined) : undefined
  const { active } = useCardActivity(frame.visibilityRef, () => frame.active)
  const selections = createMemo(() => Object.entries(frame.widget.cardParams ?? {}).map(([key, param]) => {
    const override = frame.patch?.params?.[key]
    const rule = isLiveCardsSelection(override) ? override : param.default
    if (rule.type === "board") return { key, title: param.title, value: rule, ids: boardCardIds() }
    // Standalone requests without a cards parameter use the Board as their explicit scope.
    const boardOnly = !target && !frame.widget.cardParams?.cards
    const ids = [...new Set(rule.cardIds)].filter(id => boardOnly ? boardCardIds().includes(id) : applicationData().liveCards[id]?.feedId).sort()
    const value: LiveCardsSelection = { type: "cards", cardIds: ids }
    return { key, title: param.title, value, ids }
  }))
  const resolvedParams = createMemo(() => Object.fromEntries([
    ...Object.entries(frame.widget.params ?? {}).map(([key, param]) => {
      const value = deep(frame.patch?.params?.[key] ?? param.default)
      const normalized = validateFeedParamValue(param, value)
      return [key, normalized.valid ? normalized.value : value]
    }),
    ...selections().map(({ key, ids }) => [key, ids]),
  ]))
  // Match the daemon's implicit History scope. Standalone previews also need
  // every independently selected card in the SDK request's allowed inputs.
  const scope = createMemo(() => selections().find(field => field.key === "cards")?.ids ?? boardCardIds())
  const previewCardIds = createMemo(() => !target && frame.widget.cardParams?.cards && selections().length > 1
    ? selections().flatMap(field => field.ids)
    : undefined)
  const live = useWidgetData(() => ({
    widgetId: frame.widget.id,
    liveWidgetId: target?.id,
    browserConnectionId: frame.browserConnectionId,
    cardIds: scope(),
    previewCardIds: previewCardIds(),
    dataRevision: frame.widget.dataRevision,
    params: resolvedParams(),
    on: frame.widget.on,
  }), () => active() && frame.widget.hasData && !frame.preview?.sample)
  if (untrack(() => frame.preview)) onSettled(() => frame.preview?.bind(live))
  const dataQuery = () => frame.preview?.sample ?? live
  const errorMessage = createMemo(() => {
    if (frame.connectionError || !frame.widget.hasData)
      return frame.connectionError
    if (dataQuery().data?.errors.includes("WIDGET_REFRESH_FAILED"))
      return i18n.t("widgetRefreshFailed")
    return dataQuery().error?.message
  })
  const isContentLoading = createMemo(() => frame.widget.hasData && !errorMessage() && dataQuery().isLoading)
  const [viewStatus, setViewStatus] = createSignal<string>()
  const liveCardData = createMemo(() => {
    const view = frame.widget.view
    const result = dataQuery().data
    if (!view || !result) return undefined
    const raw = result.data
    const data = view.query ? isRecord(raw) ? raw[view.query] : undefined : raw
    try {
      return { items: parseWidgetItems(data) }
    } catch (error) {
      return { items: [], error: error instanceof Error ? error.message : "Invalid Widget data" }
    }
  })
  const contentStatus = createMemo(() => {
    if (frame.widget.hasData && !dataQuery().data) return viewStatus() ?? i18n.t("widgetDataEmpty")
    const list = liveCardData()
    if (list) return list.error ?? (list.items.length === 0 && !dataQuery().data?.blockedCount ? "No matching items." : undefined)
    return viewStatus()
  })
  const statusMessage = createMemo(() => isContentLoading() ? undefined : errorMessage() ?? contentStatus())
  return (
    <article ref={sortable?.setNodeRef} data-short={frame.layout.height === 1 || undefined} class="group/widget relative h-full min-h-0 select-none">
      <CardFrame
        color={color()}
        previewColor={preview().color}
        dragHandleRef={sortable?.dragHandleRef}
        front={face => (
          <CardFrontFace
            kind="widget"
            color={color()}
            avatarSeed={frame.widget.id}
            icon={metadata()?.icon || frame.widget.icon}
            appOwnedIcon={!metadata()?.icon}
            badge={metadata()?.badge}
            desc={metadata()?.desc}
            home={metadata()?.home}
            sourceTitle={title()}
            dragHandleRef={face.dragHandleRef}
            onFlip={target ? face.flip : undefined}
            fetching={dataQuery().isFetching}
            status={statusMessage()}
            clipOnChild={!!frame.widget.view}
          >
            {frame.widget.view
              ? (
                  <FeedImageProvider active={active()} browserConnectionId={frame.browserConnectionId}>
                    <CardNewsList
                      blockedCount={dataQuery().data?.blockedCount}
                      feedKey={target?.id ?? frame.widget.id}
                      fetching={dataQuery().isFetching}
                      presentationType={displayMode()}
                      items={liveCardData()?.items ?? []}
                      fallback={liveCardData()?.error && <FeedErrorState onRefresh={dataQuery().refetch} />}
                    />
                  </FeedImageProvider>
                )
              : (
                  <div class="relative min-h-0 flex-1" aria-busy={dataQuery().isFetching ? "true" : "false"}>
                    <WidgetFrame
                      widget={frame.widget}
                      liveWidgetId={target?.id}
                      layout={frame.layout}
                      params={resolvedParams()}
                      active={active() && face.active}
                      title={title()}
                      color={face.active ? color() : preview().color ?? color()}
                      data={dataQuery().data}
                      error={errorMessage()}
                      loading={isContentLoading()}
                      onTiming={frame.preview?.timing}
                      onStatus={setViewStatus}
                      onRefresh={dataQuery().refetch}
                    />
                  </div>
                )}
          </CardFrontFace>
        )}
        back={face => target && (
          <CardBackFace
            active={face.active && active()}
            definitionId={frame.widget.id}
            refresh={frame.widget.hasData ? live : undefined}
            updatedAt={frame.widget.hasData ? dataQuery().data?.refreshedAt : undefined}
            refreshError={errorMessage()}
            target={target}
            avatarSeed={frame.widget.id}
            icon={preview().icon || frame.widget.icon}
            appOwnedIcon={!preview().icon}
            badge={preview().badge}
            desc={preview().desc}
            home={preview().home}
            sourceTitle={preview().title || frame.widget.title}
            dragHandleRef={face.dragHandleRef}
            onFlip={face.flip}
          >
            <WidgetEditForm
              target={target}
              widget={frame.widget}
              selections={selections()}
              initialValues={frame.patch?.params}
              metadata={{ ...metadata(), title: title(), color: color(), presentation: presentation() }}
              onPreviewMetadataChange={setPreviewMetadata}
            />
          </CardBackFace>
        )}
      />
    </article>
  )
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
export function MissingWidgetCard(props: {
  target: BoardItemTarget<"widget">
  widgetId: string
  snapshot: WidgetAppearanceSnapshot | undefined
}): JSX.Element {
  const i18n = useI18n()
  const title = createMemo(() => props.snapshot?.title ?? props.widgetId)
  const color = createMemo(() => props.snapshot?.color ?? "slate")
  // A removed definition is an error: snapshot data must never render.
  return (
    <article class={`relative h-full min-h-0 select-none ${color()}`}>
      <CardFrontFace kind="widget" color={color()} avatarSeed={props.widgetId} sourceTitle={title()} actions={<DeleteCardButton target={props.target} />}>
        <div class="relative flex size-full flex-col items-center justify-center gap-1 p-4 text-center">
          <p class="text-sm font-medium">{title()}</p>
          <p class="text-xs text-muted-foreground">{i18n.t("widgetDefinitionMissing")}</p>
        </div>
      </CardFrontFace>
    </article>
  )
}
