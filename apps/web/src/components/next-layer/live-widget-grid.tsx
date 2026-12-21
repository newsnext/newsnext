import type { LiveCardsSelection, LiveWidget, WidgetMetadata } from "@newsnext/sdk/models"
import type { JSX } from "@solidjs/web"
import type { Accessor } from "solid-js"
import type { WidgetAppearanceSnapshot } from "./catalog/widget-appearance"
import type { LocalWidgetManifest } from "./catalog/widget-manifest"
import type { SortableWidgetNode } from "./grid/sortable-widget-grid"
import type { Board } from "@/lib/board"
import type { WidgetLayoutSpan } from "@/lib/widget/widget-host"
import { MIN_WIDGET_WIDTH, widgetVisibleInterval } from "@newsnext/sdk/models"
import { FlipAnimate } from "@newsnext/ui/components/flip-animate"
import { isEqual } from "es-toolkit"
import { createEffect, createMemo, createSignal, deep, For, onSettled, snapshot, untrack } from "solid-js"
import { CardId, formatCardId } from "@/components/card-shell/card-id"
import { CardHeader, CardHeaderActionButton } from "@/components/card-shell/card-header"
import { CardContentBackground } from "@/components/card-shell/card-refresh"
import { CardBackContent, CardShell } from "@/components/card-shell/index"
import { CardMetadataSettings } from "@/components/card-shell/settings/metadata-settings"
import { ParameterSettings } from "@/components/card-shell/settings/parameter-settings"
import { FeedImageProvider } from "@/components/feed-image-provider"
import { PhArrowCircleLeftDuotone, PhArrowCounterClockwise, PhInfoDuotone } from "@/components/icons/ph"
import { FeedStatusMessage } from "@/components/live-card/card-feed-state"
import { useDocumentVisible } from "@/hooks/use-document-visible"
import { useFeedParams } from "@/hooks/use-feed-params"
import { useI18n } from "@/hooks/use-i18n"
import { useInView } from "@/hooks/use-in-view"
import { useSortable } from "@/hooks/use-sortable"
import { actions } from "@/lib/actions"
import { isWidgetSize, isWidgetStatus } from "@/lib/widget/widget-host"
import { boards } from "@/store/board"
import { readWidgetAppearanceSnapshots, rememberWidgetAppearances } from "./catalog/widget-appearance"
import { useWidgetDefinitions } from "./catalog/use-widget-definitions"
import { useWidgetData } from "./data/use-live-widget-data"
import { parseWidgetItems } from "./data/widget-items"
import { SortableWidgetGrid } from "./grid/sortable-widget-grid"
import { clampWidgetWidth } from "./grid/widget-layout"
import { DeleteWidgetButton, WidgetBoardSelect } from "./widget-actions"
import { WidgetDataStatus } from "./widget-data-status"
import { WidgetItemListContent } from "./widget-item-list-content"
import { WidgetPreviewBridge } from "./widget-preview-bridge"
import { bindWidgetSdk } from "./widget-sdk"
import { WidgetWordCloudContent } from "./word-cloud/word-cloud-content"
import { parseWordCloudRows } from "./word-cloud/word-cloud-data"

const WIDGET_PROTOCOL_VERSION = 1
interface LiveWidgetCardProps {
  widget: LocalWidgetManifest
  boardId: string
  cards: Board["nowLayer"]["liveCards"]
  /** Only a saved placement owns storage, drag handles and an editable back. */
  placement?: LiveWidget
  visibilityRef: { current: HTMLElement | null }
  active: boolean
  connectionError?: string
  layout: WidgetLayoutSpan
}
export function LiveWidgetCard(frame: LiveWidgetCardProps) {
  const i18n = useI18n()
  // Grid slots are keyed by placement. The picker keys unplaced previews by definition.
  const liveWidgetId = untrack(() => frame.placement?.liveWidgetId)
  const metadata = () => frame.placement?.patch?.metadata
  const cardIds = createMemo(() => frame.widget.usesBoard ? frame.cards.map(card => card.cardId) : [])
  const [previewMetadata, setPreviewMetadata] = createSignal<WidgetMetadata | null>(null)
  const title = createMemo(() => metadata()?.title || frame.widget.title)
  const presentation = createMemo(() => metadata()?.presentation ?? (frame.widget.view?.preset === "live-card" ? frame.widget.view.presentation : undefined))
  const displayMode = createMemo(() => {
    const mode = presentation()
    return mode === "auto" ? undefined : mode
  })
  const previewTitle = createMemo(() => previewMetadata()?.title ?? title())
  const color = createMemo(() => metadata()?.color ?? frame.widget.color)
  const previewColor = createMemo(() => previewMetadata()?.color ?? color())
  const [isFlipped, setIsFlipped] = createSignal(false)
  const containerColor = createMemo(() => isFlipped() ? previewColor() : color())
  const sortable = liveWidgetId ? useSortable(() => frame.active ? { kind: "widget", id: liveWidgetId, boardId: frame.boardId } : undefined) : undefined
  const [iframeElement, setIframeElement] = createSignal<HTMLIFrameElement>()
  const iframeRef = { current: null as HTMLIFrameElement | null }
  const loadedRef = { current: false }
  const visibility = useInView(frame.visibilityRef)
  const documentVisible = useDocumentVisible()
  const active = createMemo(() => frame.active && visibility.visible && documentVisible())
  const mountView = createMemo<boolean>(previous => Boolean(previous || active()))
  const parameterState = useFeedParams({
    get params() {
      return frame.widget.params
    },
    get initialValues() {
      return frame.placement?.patch?.params
    },
  })
  function selection(key: string): LiveCardsSelection {
    const value = frame.placement?.patch?.params?.[key]
    if (isRecord(value) && value.type === "cards" && Array.isArray(value.cardIds)) return { type: "cards", cardIds: value.cardIds }
    if (isRecord(value) && value.type === "board") return { type: "board" }
    return frame.widget.cardParams![key]!.default
  }
  const resolvedParams = createMemo(() => {
    const params = Object.entries(frame.widget.params ?? {}).map(([key, param]) => [key, deep(parameterState.savedParams[key] ?? param.default)])
    const cards = Object.keys(frame.widget.cardParams ?? {}).map((key) => {
      const rule = selection(key)
      return [key, cardIds().filter(id => rule.type === "board" || rule.cardIds.includes(id)).sort()]
    })
    return Object.fromEntries([...params, ...cards])
  })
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
  const [viewHeight, setViewHeight] = createSignal<number>()
  const viewData = createMemo(() => {
    const data = dataQuery.data?.data
    const key = frame.widget.view?.query
    return key ? isRecord(data) ? data[key] : undefined : data
  })
  const wordCloudData = createMemo(() => {
    const view = wordCloudView()
    if (!view)
      return undefined
    try {
      return {
        rows: parseWordCloudRows(viewData(), view),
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
    try {
      return { items: parseWidgetItems(viewData()) }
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
  async function saveParams(params: Record<string, unknown>): Promise<void> {
    if (!liveWidgetId) return
    // Card selections are edited separately and survive a reset of the ordinary fields.
    const patch = Object.fromEntries(Object.keys(frame.widget.params ?? {}).map(key => [key, params[key] ?? null]))
    await actions.liveWidget.configure({ liveWidgetId, patch: { params: patch } })
    parameterState.commitParams(params)
  }
  const dataPayload = createMemo(() => {
    // Snapshot the store roots before spreading them into a plain postMessage payload.
    const data = frame.widget.hasData ? deep(dataQuery.data) : undefined
    const error = errorMessage()
    const status = error ? "error" : isContentLoading() ? "loading" : "ready"
    return { ...data, ...(error ? { error } : undefined), stale: status !== "ready", status }
  })
  const previewData = createMemo(() => {
    const value = dataPayload().data
    return isRecord(value) ? value : {}
  })
  /** Host→content: send payload after `ready`, re-send on load/refresh. Status is loading|ready|error. */
  const message = createMemo(() => ({
    ...dataPayload(),
    params: resolvedParams(),
    on: deep(frame.widget.on),
    active: active() && !isFlipped(),
    type: "newsnext.widget.data",
    version: WIDGET_PROTOCOL_VERSION,
    widgetId: frame.widget.id,
    liveWidgetId,
    layout: deep(frame.layout),
  }), { equals: isEqual })
  const sendMessage = (payload: ReturnType<typeof message>) => iframeRef.current?.contentWindow?.postMessage(payload, "*")
  const postData = () => sendMessage(untrack(message))
  const postTheme = () => {
    const iframe = iframeRef.current
    if (!iframe)
      return
    iframe.contentWindow?.postMessage({
      type: "newsnext.widget.theme",
      version: WIDGET_PROTOCOL_VERSION,
      theme: untrack(containerColor),
    }, "*")
  }
  createEffect(() => [iframeElement(), containerColor()] as const, () => postTheme())
  createEffect(iframeElement, (iframe) => {
    if (!iframe) return
    setViewHeight(undefined)
    const handleMessage = (event: MessageEvent<unknown>) => {
      if (event.source !== iframe.contentWindow)
        return
      if (isWidgetReady(event.data, "newsnext.widget.theme.ready")) {
        postTheme()
        return
      }
      if (isWidgetReady(event.data, "newsnext.widget.ready")) {
        postData()
        return
      }
      if (isWidgetStatus(event.data))
        setViewStatus(event.data.message ?? undefined)
      if (isWidgetSize(event.data))
        setViewHeight(event.data.height)
    }
    window.addEventListener("message", handleMessage)
    return () => window.removeEventListener("message", handleMessage)
  })
  createEffect(() => iframeElement() && message(), (payload) => {
    if (payload && loadedRef.current)
      sendMessage(payload)
  })
  return (
    <article ref={sortable?.setNodeRef} data-short={frame.layout.height === 1 || undefined} class={`group/widget relative h-full min-h-0 select-none ${containerColor()}`}>
      <FlipAnimate
        rotate="y"
        flipped={isFlipped()}
        front={(
          <WidgetFace
            // Seed by stable Widget ID (not title) so renames keep the same avatar on both faces.
            icon={frame.widget.icon}
            avatarSeed={frame.widget.id}
            title={title()}
            metadata={metadata()}
            headerRef={isFlipped() ? undefined : sortable?.setHandleRef}
            isFetching={dataQuery.isFetching}
            statusMessage={statusMessage()}
            actions={liveWidgetId && (
              <>
                {frame.widget.hasData && (
                  <CardHeaderActionButton type="button" aria-label={i18n.t("refresh")} title={i18n.t("refresh")} disabled={!active() || dataQuery.isFetching} onClick={() => void dataQuery.refetch()}>
                    <PhArrowCounterClockwise class={dataQuery.isFetching ? "motion-safe:animate-spin [animation-direction:reverse]" : undefined} />
                  </CardHeaderActionButton>
                )}
                <CardHeaderActionButton type="button" aria-label={i18n.t("widgetDetails")} onClick={() => setIsFlipped(true)}>
                  <PhInfoDuotone />
                </CardHeaderActionButton>
              </>
            )}
          >
            {wordCloudView()
              ? (<WidgetWordCloudContent rows={wordCloudData()?.rows ?? []} layout={frame.layout} />)
              : frame.widget.view?.preset === "live-card"
                ? (<FeedImageProvider active={active()}><WidgetItemListContent color={color()} ui={{ ...frame.widget.view, presentation: displayMode() }} title={title()} items={liveCardData()?.items ?? []} failed={Boolean(liveCardData()?.error)} onRefresh={dataQuery.refetch} /></FeedImageProvider>)
                : (
                    <>
                      <div class="size-full overflow-y-auto p-4">
                        <For each={mountView() ? [`${frame.widget.url}:${frame.widget.viewRevision}`] : []}>
                          {() => {
                            const elementRef = { current: null as HTMLIFrameElement | null }
                            onSettled(() => {
                              const element = elementRef.current
                              if (!element)
                                return
                              loadedRef.current = false
                              const unbind = bindWidgetSdk(element, { widgetId: frame.widget.id, liveWidgetId, refresh: async () => {
                                if (frame.widget.hasData) await dataQuery.refetch()
                              } })
                              return () => {
                                unbind()
                                if (iframeRef.current === element) {
                                  iframeRef.current = null
                                  loadedRef.current = false
                                  setIframeElement(undefined)
                                }
                              }
                            })
                            return (
                              <iframe
                                ref={(element) => {
                                  elementRef.current = element
                                  iframeRef.current = element
                                  setIframeElement(element)
                                }}
                                class="relative m-0 block w-full border-0 bg-transparent"
                                style={{ height: viewHeight() ? `${viewHeight()}px` : "100%" }}
                                referrerpolicy="no-referrer"
                                sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
                                src={frame.widget.url}
                                title={title()}
                                onLoad={() => {
                                  loadedRef.current = true
                                  // Keep any content height reported before the load event.
                                  setViewStatus(undefined)
                                  postTheme()
                                  postData()
                                }}
                              />
                            )
                          }}
                        </For>
                      </div>
                      {liveWidgetId && <WidgetPreviewBridge iframe={iframeElement()} active={active() && !isFlipped()} queries={previewData()} revision={dataPayload().refreshedAt ?? 0} title={title()} color={color()} />}
                    </>
                  )}
          </WidgetFace>
        )}
        back={liveWidgetId && (
          <WidgetFace
            icon={frame.widget.icon}
            avatarSeed={frame.widget.id}
            title={previewTitle() || frame.widget.title}
            metadata={{ ...metadata(), ...previewMetadata() }}
            headerRef={isFlipped() ? sortable?.setHandleRef : undefined}
            back={{ boardId: frame.boardId, widgetId: frame.widget.id, liveWidgetId }}
            actions={(
              <>
                <DeleteWidgetButton liveWidgetId={liveWidgetId} />
                <CardHeaderActionButton type="button" aria-label={i18n.t("widgetFront")} onClick={() => setIsFlipped(false)}>
                  <PhArrowCircleLeftDuotone />
                </CardHeaderActionButton>
              </>
            )}
          >
            <For each={Object.keys(frame.widget.cardParams ?? {})}>
              {(key) => {
                const update = (rule: LiveCardsSelection) => actions.liveWidget.configure({ liveWidgetId, patch: { params: { [key]: rule } } })
                const selected = () => resolvedParams()[key] as string[]
                return (
                  <fieldset class="grid gap-1 text-sm">
                    <legend class="font-medium">{frame.widget.cardParams![key]!.title}</legend>
                    <label class="flex items-center gap-2">
                      <input type="checkbox" checked={selection(key).type === "board"} onChange={event => void update(event.currentTarget.checked ? { type: "board" } : { type: "cards", cardIds: [] })} />
                      {i18n.t("widgetAllCards")}
                    </label>
                    <For each={frame.cards} keyed={card => card.cardId}>
                      {(card) => {
                        const id = card().cardId
                        return (
                          <label class="flex items-center gap-2">
                            <input type="checkbox" checked={selected().includes(id)} onChange={event => void update({ type: "cards", cardIds: event.currentTarget.checked ? [...selected(), id] : selected().filter(item => item !== id) })} />
                            {card().source.title}
                            {" "}
                            ·
                            {card().feedId}
                          </label>
                        )
                      }}
                    </For>
                  </fieldset>
                )
              }}
            </For>
            <ParameterSettings params={frame.widget.params} draftFeedParams={parameterState.draftParams} hasFeedParams={parameterState.hasParams} hasFeedParamChanges={parameterState.isDirty} feedParamValidation={parameterState.validation} onFeedParamChange={parameterState.updateDraftParam} onSaveFeedParams={() => saveParams(parameterState.getDraftParams())} onResetFeedParams={() => saveParams({})} onDiscardFeedParams={parameterState.discardDraftParams} />
            <CardMetadataSettings
              widget
              liveCardPreset={frame.widget.view?.preset === "live-card"}
              displayTitle={i18n.t("widgetDisplay")}
              metadata={{ ...metadata(), title: title(), color: color(), presentation: presentation() }}
              onPreviewMetadataChange={setPreviewMetadata}
              onReset={async () => {
                await actions.liveWidget.configure({ liveWidgetId, patch: { metadata: null } })
              }}
              onSave={async (changes) => {
                await actions.liveWidget.configure({ liveWidgetId, patch: { metadata: { ...metadata(), ...changes } } })
              }}
            />
            <WidgetDataStatus
              hasData={frame.widget.hasData}
              loading={dataQuery.isFetching}
              error={errorMessage()}
              refreshedAt={dataQuery.data?.refreshedAt}
              files={frame.widget.dataFiles}
              cardCount={cardIds().length}
            />
          </WidgetFace>
        )}
      />
    </article>
  )
}
interface WidgetFaceProps {
  icon?: string
  avatarSeed: string
  metadata?: WidgetMetadata
  title: string
  headerRef?: (element: HTMLDivElement | null) => void
  back?: { boardId: string, widgetId: string, liveWidgetId: string }
  isFetching?: boolean
  statusMessage?: string
  actions: JSX.Element
  children: JSX.Element
}
function WidgetFace(props: WidgetFaceProps): JSX.Element {
  return (
    <CardShell header={<CardHeader icon={props.metadata?.icon || props.icon} appOwnedIcon={!props.metadata?.icon} heading={props.back && <WidgetBoardSelect boardId={props.back.boardId} liveWidgetId={props.back.liveWidgetId} />} avatarSeed={props.avatarSeed} title={props.title} sourceTitle={props.title} badge={props.metadata?.badge} desc={props.metadata?.desc} home={props.metadata?.home} dragHandleRef={props.headerRef} actions={props.actions} />}>
      {props.back
        ? <CardBackContent footer={<CardId widget id={formatCardId(props.back.widgetId, props.back.liveWidgetId)} />}>{props.children}</CardBackContent>
        : (
            <div class="relative min-h-0 flex-1 overflow-hidden rounded-2xl">
              <CardContentBackground isFetching={props.isFetching ?? false} />
              <div class="relative size-full min-h-full" aria-busy={props.isFetching ? "true" : "false"}>
                {props.children}
              </div>
              {props.statusMessage && <FeedStatusMessage message={props.statusMessage} />}
            </div>
          )}
    </CardShell>
  )
}
function isWidgetReady(value: unknown, type: "newsnext.widget.ready" | "newsnext.widget.theme.ready"): boolean {
  return isRecord(value) && value.type === type && value.version === WIDGET_PROTOCOL_VERSION
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
interface LiveWidgetGridProps {
  boardId: string
  onReady?: () => void
  viewReady: boolean
}
export function LiveWidgetGrid(props: LiveWidgetGridProps) {
  const i18n = useI18n()
  const catalog = useWidgetDefinitions()
  const board = createMemo(() => boards().find(candidate => candidate.id === props.boardId))
  // Read synchronously every render: tiny payload, and always current with
  // removals that happen between catalog updates.
  const appearanceSnapshots = createMemo(() => {
    void catalog.widgets
    return readWidgetAppearanceSnapshots()
  })
  createEffect(() => [snapshot(deep(catalog.widgets))] as const, ([currentWidgets]) => {
    // Snapshot appearance on every catalog update so a removed definition
    // can still render name/color with a reason instead of disappearing.
    if (currentWidgets.length === 0)
      return
    rememberWidgetAppearances(currentWidgets)
  })
  // Board order is preserved: a removed definition renders its snapshot
  // placeholder in place instead of disappearing or jumping to the end.
  const manifests = createMemo(() => new Map(catalog.widgets.map(widget => [widget.id, widget])))
  const placements = createMemo(() => new Map(board()?.nextLayer.liveWidgets.map(placement => [placement.liveWidgetId, placement])))
  const nodes = createMemo<SortableWidgetNode[]>(() => Array.from(placements().values(), ({ liveWidgetId, widgetId, layout }) => {
    const manifest = manifests().get(widgetId)
    const minW = manifest ? clampWidgetWidth(manifest.minWidth) : MIN_WIDGET_WIDTH
    const minH = manifest?.minHeight ?? 1
    return {
      id: liveWidgetId,
      w: Math.max(minW, clampWidgetWidth(layout.width)),
      h: Math.max(minH, layout.height),
      minW,
      minH,
    }
  }))
  const renderItem = (node: Accessor<SortableWidgetNode>, visibilityRef: LiveWidgetCardProps["visibilityRef"]) => {
    const displayLayout = createMemo<WidgetLayoutSpan>((previous) => {
      const { w, h } = node()
      return previous?.width === w && previous.height === h ? previous : { width: w, height: h }
    })
    const placement = createMemo<LiveWidget>(previous => placements().get(node().id) ?? previous!)
    const widget = createMemo(() => manifests().get(placement().widgetId))
    return (
      <>
        {widget()
          ? (
              <LiveWidgetCard
                widget={widget()!}
                boardId={props.boardId}
                cards={board()?.nowLayer.liveCards ?? []}
                placement={placement()}
                visibilityRef={visibilityRef}
                active={props.viewReady && catalog.connected}
                connectionError={catalog.error}
                layout={displayLayout()}
              />
            )
          : <MissingWidgetCard liveWidgetId={placement().liveWidgetId} widgetId={placement().widgetId} snapshot={appearanceSnapshots()[placement().widgetId]} />}
      </>
    )
  }
  const message = createMemo(() => {
    if (catalog.isLoading) return
    if (catalog.error && !catalog.widgets.length) return catalog.error
    if (!placements().size) return i18n.t("noLocalWidgets")
  })
  // Only an empty layer bypasses the grid's measurement before scroll restoration.
  createEffect(() => message() ? props.onReady : undefined, onReady => onReady?.())
  return (
    <>
      {catalog.isLoading
        ? null
        : message()
          ? <NextLayerMessage>{message()}</NextLayerMessage>
          : <SortableWidgetGrid onReady={props.onReady} nodes={nodes()} enabled={props.viewReady} label={i18n.t("nextLayerWidgets")} onMove={move => actions.nextLayer.moveWidget({ boardId: props.boardId, ...move })} onResize={size => actions.liveWidget.resize({ boardId: props.boardId, ...size })} renderItem={renderItem} />}
    </>
  )
}
function MissingWidgetCard(props: {
  liveWidgetId: string
  widgetId: string
  snapshot: WidgetAppearanceSnapshot | undefined
}): JSX.Element {
  const i18n = useI18n()
  const title = createMemo(() => props.snapshot?.title ?? props.widgetId)
  const color = createMemo(() => props.snapshot?.color ?? "slate")
  // A removed definition is an error: snapshot data must never render.
  return (
    <article class={`relative h-full min-h-0 select-none ${color()}`}>
      <WidgetFace avatarSeed={props.widgetId} title={title()} actions={<DeleteWidgetButton liveWidgetId={props.liveWidgetId} />}>
        <div class="relative flex size-full flex-col items-center justify-center gap-1 p-4 text-center">
          <p class="text-sm font-medium">{title()}</p>
          <p class="text-xs text-muted-foreground">{i18n.t("widgetDefinitionMissing")}</p>
        </div>
      </WidgetFace>
    </article>
  )
}
function NextLayerMessage(props: {
  children: JSX.Element
}) {
  return <div class="flex min-h-[50vh] items-center justify-center px-6 text-center text-sm text-muted-foreground">{props.children}</div>
}
