import type { LiveCardsSelection, WidgetMetadata, WidgetPatch } from "@newsnext/sdk/models"
import type { JSX } from "@solidjs/web"
import type { BoardSlotRef } from "@/components/board-view/board-item"
import type { Board, LiveWidgetLayout } from "@/lib/board"
import type { BoardItemTarget } from "@/lib/board/board-item"
import type { WidgetAppearanceSnapshot } from "./catalog/widget-appearance"
import type { LocalWidgetManifest } from "./catalog/widget-manifest"
import { widgetVisibleInterval } from "@newsnext/sdk/models"
import { createMemo, createSignal, deep, untrack } from "solid-js"
import { CardBackFace } from "@/components/card-shell/card-back-face"
import { CardFrontFace } from "@/components/card-shell/card-front-face"
import { CardFrame } from "@/components/card-shell/card-frame"
import { CardHeaderActionButton } from "@/components/card-shell/card-header"
import { DeleteCardButton } from "@/components/card-shell/settings/delete-card-button"
import { FeedImageProvider } from "@/components/feed-image-provider"
import { PhArrowCounterClockwise } from "@/components/icons/ph"
import { FeedErrorState } from "@/components/live-card/card-feed-state"
import { CardNewsList } from "@/components/live-card/card-items"
import { useCardActivity } from "@/hooks/use-card-activity"
import { useI18n } from "@/hooks/use-i18n"
import { useSortable } from "@/hooks/use-sortable"
import { useWidgetData } from "./data/use-live-widget-data"
import { parseWidgetItems } from "./data/widget-items"
import { WidgetDataStatus } from "./widget-data-status"
import { WidgetEditForm } from "./widget-edit-form"
import { WidgetFrame } from "./widget-frame"
import { WidgetWordCloudContent } from "./word-cloud/word-cloud-content"
import { parseWordCloudRows } from "./word-cloud/word-cloud-data"

interface LiveWidgetCardProps {
  widget: LocalWidgetManifest
  cards: Board["nowLayer"]["liveCards"]
  /** Only a saved placement owns storage, drag handles and an editable back. */
  target?: BoardItemTarget<"widget">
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
  const cardIds = createMemo(() => frame.widget.usesBoard ? frame.cards.map(card => card.cardId) : [])
  const [previewMetadata, setPreviewMetadata] = createSignal<WidgetMetadata | null>(null)
  const title = createMemo(() => metadata()?.title || frame.widget.title)
  const presentation = createMemo(() => metadata()?.presentation ?? (frame.widget.view?.preset === "live-card" ? frame.widget.view.presentation : undefined))
  const displayMode = createMemo(() => {
    const mode = presentation()
    return mode === "auto" ? undefined : mode
  })
  const preview = createMemo(() => ({ ...metadata(), ...previewMetadata() }), { lazy: true })
  const color = createMemo(() => metadata()?.color ?? frame.widget.color)
  const sortable = target ? useSortable(() => frame.sortable ? target : undefined) : undefined
  const { active } = useCardActivity(frame.visibilityRef, () => frame.active)
  const selections = createMemo(() => Object.entries(frame.widget.cardParams ?? {}).map(([key, param]) => {
    const rule = cardSelection(frame.patch?.params?.[key], param.default)
    const ids = cardIds().filter(id => rule.type === "board" || rule.cardIds.includes(id)).sort()
    return { key, title: param.title, all: rule.type === "board", ids }
  }))
  const resolvedParams = createMemo(() => Object.fromEntries([
    ...Object.entries(frame.widget.params ?? {}).map(([key, param]) => [key, deep(frame.patch?.params?.[key] ?? param.default)]),
    ...selections().map(({ key, ids }) => [key, ids]),
  ]))
  const dataQuery = useWidgetData(() => ({
    widgetId: frame.widget.id,
    cardIds: cardIds(),
    dataRevision: frame.widget.dataRevision,
    params: resolvedParams(),
    on: frame.widget.on,
  }), () => active() && frame.widget.hasData)
  const wordCloudView = createMemo(() => frame.widget.view?.preset === "word-cloud" ? frame.widget.view : undefined)
  const errorMessage = createMemo(() => {
    if (frame.connectionError || !frame.widget.hasData)
      return frame.connectionError
    if (dataQuery.data?.errors.includes("WIDGET_REFRESH_FAILED"))
      return i18n.t("widgetRefreshFailed")
    return dataQuery.error?.message
  })
  const isContentLoading = createMemo(() => frame.widget.hasData && !errorMessage() && !dataQuery.data && (widgetVisibleInterval(frame.widget.on) !== false || dataQuery.isFetching))
  const [viewStatus, setViewStatus] = createSignal<string>()
  const viewData = createMemo(() => {
    const data = dataQuery.data?.data
    const key = frame.widget.view?.query
    return key ? isRecord(data) ? data[key] : undefined : data
  })
  const wordCloudData = createMemo(() => {
    const view = wordCloudView()
    if (!view)
      return undefined
    const data = viewData()
    try {
      return {
        rows: parseWordCloudRows(data, view),
        error: undefined,
      }
    } catch (error) {
      return {
        rows: [],
        error: error instanceof Error ? error.message : "Invalid word cloud data.",
      }
    }
  })
  const liveCardData = createMemo(() => {
    if (frame.widget.view?.preset !== "live-card" || !dataQuery.data) return undefined
    const data = viewData()
    try {
      return { items: parseWidgetItems(data) }
    } catch (error) {
      return { items: [], error: error instanceof Error ? error.message : "Invalid Widget data" }
    }
  })
  const contentStatus = createMemo(() => {
    if (frame.widget.hasData && !dataQuery.data) return viewStatus() ?? i18n.t("widgetDataEmpty")
    const list = liveCardData()
    if (list) return list.error ?? (list.items.length === 0 ? "No matching items." : undefined)
    const cloud = wordCloudData()
    if (cloud)
      return cloud.error ?? (cloud.rows.length === 0 ? i18n.t("widgetDataEmpty") : undefined)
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
            fetching={dataQuery.isFetching}
            status={statusMessage()}
            clipOnChild={frame.widget.view?.preset === "live-card"}
            actions={target && frame.widget.hasData && (
              <CardHeaderActionButton type="button" aria-label={i18n.t("refresh")} title={i18n.t("refresh")} disabled={!active() || dataQuery.isFetching} onClick={() => void dataQuery.refetch()}>
                <PhArrowCounterClockwise class={dataQuery.isFetching ? "motion-safe:animate-spin [animation-direction:reverse]" : undefined} />
              </CardHeaderActionButton>
            )}
          >
            {frame.widget.view?.preset === "live-card"
              ? (
                  <FeedImageProvider active={active()}>
                    <CardNewsList
                      feedKey={target?.id ?? frame.widget.id}
                      fetching={dataQuery.isFetching}
                      presentationType={displayMode()}
                      items={liveCardData()?.items ?? []}
                      fallback={liveCardData()?.error && <FeedErrorState onRefresh={dataQuery.refetch} />}
                    />
                  </FeedImageProvider>
                )
              : (
                  <div class="relative min-h-0 flex-1" aria-busy={dataQuery.isFetching ? "true" : "false"}>
                    {wordCloudView()
                      ? <WidgetWordCloudContent rows={wordCloudData()?.rows ?? []} layout={frame.layout} />
                      : (
                          <WidgetFrame
                            widget={frame.widget}
                            liveWidgetId={target?.id}
                            layout={frame.layout}
                            params={resolvedParams()}
                            active={active() && face.active}
                            title={title()}
                            color={face.active ? color() : preview().color ?? color()}
                            data={dataQuery.data}
                            error={errorMessage()}
                            loading={isContentLoading()}
                            onStatus={setViewStatus}
                            onRefresh={dataQuery.refetch}
                          />
                        )}
                  </div>
                )}
          </CardFrontFace>
        )}
        back={face => target && (
          <CardBackFace
            definitionId={frame.widget.id}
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
              cards={frame.cards}
              selections={selections()}
              initialValues={frame.patch?.params}
              metadata={{ ...metadata(), title: title(), color: color(), presentation: presentation() }}
              onPreviewMetadataChange={setPreviewMetadata}
            />
            <WidgetDataStatus
              hasData={frame.widget.hasData}
              loading={dataQuery.isFetching}
              error={errorMessage()}
              refreshedAt={dataQuery.data?.refreshedAt}
              files={frame.widget.dataFiles}
              cardCount={cardIds().length}
            />
          </CardBackFace>
        )}
      />
    </article>
  )
}
function cardSelection(value: unknown, fallback: LiveCardsSelection): LiveCardsSelection {
  if (isRecord(value) && value.type === "cards" && Array.isArray(value.cardIds)) return { type: "cards", cardIds: value.cardIds }
  if (isRecord(value) && value.type === "board") return { type: "board" }
  return fallback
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
