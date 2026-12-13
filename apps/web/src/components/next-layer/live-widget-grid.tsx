import type { FeedParamSchemaMap, WidgetMetadata, WidgetTriggers } from "@newsnext/sdk/models"
import type { Color } from "@newsnext/shared/theme"
import type { JSX } from "@solidjs/web"
import type { Accessor } from "solid-js"
import type { WidgetAppearanceSnapshot } from "./catalog/widget-appearance"
import type { WidgetCatalog, WidgetView } from "./catalog/widget-manifest"
import type { SortableWidgetNode } from "./grid/sortable-widget-grid"
import type { WidgetLayoutSpan } from "@/lib/widget/widget-host"
import { MIN_WIDGET_WIDTH, widgetVisibleInterval } from "@newsnext/sdk/models"
import { FlipAnimate } from "@newsnext/ui/components/flip-animate"
import { isEqual } from "es-toolkit"
import { createEffect, createMemo, createSignal, deep, For, onSettled, snapshot, untrack } from "solid-js"
import { CardHeader, CardHeaderActionButton } from "@/components/card-shell/card-header"
import { CardContentBackground } from "@/components/card-shell/card-refresh"
import { canDragCardHeader, generateCardDragPreview } from "@/components/card-shell/drag-preview"
import { CardBackContent, CardShell } from "@/components/card-shell/index"
import { CardMetadataSettings } from "@/components/card-shell/settings/metadata-settings"
import { ParameterSettings } from "@/components/card-shell/settings/parameter-settings"
import { FeedImageProvider } from "@/components/feed-image-provider"
import { PhArrowCircleLeftDuotone, PhArrowCounterClockwise, PhInfoDuotone } from "@/components/icons/ph"
import { FeedStatusMessage } from "@/components/live-card/card-feed-state"
import { useDaemonStatus, useWidgetCatalog } from "@/hooks/use-daemon-status"
import { useDocumentVisible } from "@/hooks/use-document-visible"
import { useFeedParams } from "@/hooks/use-feed-params"
import { useI18n } from "@/hooks/use-i18n"
import { useInView } from "@/hooks/use-in-view"
import { RelativeTime } from "@/hooks/use-relative-time"
import { useSortable } from "@/hooks/use-sortable"
import { actions } from "@/lib/actions"
import { isWidgetSize, isWidgetStatus } from "@/lib/widget/widget-host"
import { boards as storeBoards } from "@/store/board"
import { readWidgetAppearanceSnapshots, rememberWidgetAppearances } from "./catalog/widget-appearance"
import { parseWidgetCatalog } from "./catalog/widget-manifest"
import { useWidgetData } from "./data/use-live-widget-data"
import { parseWidgetItems } from "./data/widget-items"
import { SortableWidgetGrid } from "./grid/sortable-widget-grid"
import { clampWidgetWidth } from "./grid/widget-layout"
import { DeleteWidgetButton, WidgetBoardSelect } from "./widget-actions"
import { WidgetItemListContent } from "./widget-item-list-content"
import { WidgetPreviewBridge } from "./widget-preview-bridge"
import { bindWidgetSdk } from "./widget-sdk"
import { WidgetWordCloudContent } from "./word-cloud/word-cloud-content"
import { parseWordCloudRows } from "./word-cloud/word-cloud-data"

const WIDGET_PROTOCOL_VERSION = 1
interface LiveWidgetCardProps {
  visibilityRef: { current: HTMLElement | null }
  metadata?: WidgetMetadata
  params?: FeedParamSchemaMap
  paramsValue?: Record<string, unknown>
  boardId: string
  color: Color
  active: boolean
  cardIds: string[]
  title: string
  url?: string
  ui?: WidgetView
  dataRevision: string
  viewRevision: string
  dataFiles: string[]
  hasData: boolean
  on?: WidgetTriggers
  connectionError?: string
  widgetId: string
  liveWidgetId: string
  /** Grid span in half-LiveCard units, forwarded to custom views. */
  layout: WidgetLayoutSpan
}
function LiveWidgetCard(frame: LiveWidgetCardProps) {
  const i18n = useI18n()
  const [previewMetadata, setPreviewMetadata] = createSignal<WidgetMetadata | null>(null)
  const title = createMemo(() => frame.metadata?.title || frame.title)
  const previewTitle = createMemo(() => previewMetadata()?.title ?? title())
  const color = createMemo(() => frame.metadata?.color ?? frame.color)
  const previewColor = createMemo(() => previewMetadata()?.color ?? color())
  const [isFlipped, setIsFlipped] = createSignal(false)
  const containerColor = createMemo(() => isFlipped() ? previewColor() : color())
  const sortable = useSortable({
    get id() {
      return frame.liveWidgetId
    },
    get kind() {
      return "widget" as const
    },
    get boardId() {
      return frame.boardId
    },
    get liveWidgetId() {
      return frame.liveWidgetId
    },
    get enabled() {
      return frame.active
    },
    get canDrag() {
      return canDragCardHeader
    },
    get onGenerateDragPreview() {
      return generateCardDragPreview
    },
  })
  const [iframeElement, setIframeElement] = createSignal<HTMLIFrameElement>()
  const iframeRef = { current: null as HTMLIFrameElement | null }
  const loadedRef = { current: false }
  const visibility = useInView(frame.visibilityRef)
  const documentVisible = useDocumentVisible()
  const active = createMemo(() => frame.active && visibility.visible && documentVisible())
  const mountView = createMemo<boolean>(previous => Boolean(previous || active()))
  const parameterState = useFeedParams({
    get params() {
      return frame.params
    },
    get initialValues() {
      return frame.paramsValue
    },
  })
  const resolvedParams = createMemo(() => Object.fromEntries(Object.entries(frame.params ?? {}).map(([key, param]) => [
    key,
    deep(parameterState.savedParams[key] ?? param.default),
  ])))
  const dataQuery = useWidgetData(() => ({
    widgetId: frame.widgetId,
    cardIds: frame.cardIds,
    dataRevision: frame.dataRevision,
    params: resolvedParams(),
    on: frame.on,
  }), () => active() && frame.hasData)
  const wordCloudView = createMemo(() => frame.ui?.preset === "word-cloud" ? frame.ui : undefined)
  const errorMessage = createMemo(() => {
    if (frame.connectionError || !frame.hasData)
      return frame.connectionError
    if (dataQuery.data?.errors.includes("WIDGET_REFRESH_FAILED"))
      return i18n.t("widgetRefreshFailed")
    return dataQuery.error?.message
  })
  const isContentLoading = createMemo(() => frame.hasData && !errorMessage() && !dataQuery.data && (widgetVisibleInterval(frame.on) !== false || dataQuery.isFetching))
  const [viewStatus, setViewStatus] = createSignal<string>()
  const [viewHeight, setViewHeight] = createSignal<number>()
  const wordCloudData = createMemo(() => {
    const view = wordCloudView()
    if (!view)
      return undefined
    const data = dataQuery.data?.queries[view.query]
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
  const contentStatus = createMemo(() => {
    const queries = dataQuery.data?.queries ?? {}
    if (frame.hasData && !dataQuery.data) return viewStatus() ?? i18n.t("widgetDataEmpty")
    if (frame.ui?.preset === "live-card") {
      try {
        return parseWidgetItems(queries[frame.ui.query]).length === 0 ? "No matching items." : undefined
      } catch (error) {
        return error instanceof Error ? error.message : "Invalid Widget data"
      }
    }
    const cloud = wordCloudData()
    if (cloud)
      return cloud.error ?? (cloud.rows.length === 0 ? i18n.t("widgetDataEmpty") : undefined)
    return viewStatus()
  })
  const statusMessage = createMemo(() => isContentLoading() ? undefined : errorMessage() ?? contentStatus())
  async function saveParams(params: Record<string, unknown>): Promise<void> {
    await actions.liveWidget.configure({ liveWidgetId: frame.liveWidgetId, patch: { params } })
    parameterState.commitParams(params)
  }
  const dataPayload = createMemo(() => {
    // Snapshot the store roots before spreading them into a plain postMessage payload.
    const data = frame.hasData ? deep(dataQuery.data) : undefined
    const error = errorMessage()
    const status = error ? "error" : isContentLoading() ? "loading" : "ready"
    return { ...data, queries: data?.queries ?? {}, ...(error ? { error } : undefined), stale: status !== "ready", status }
  })
  /** Host→content: send payload after `ready`, re-send on load/refresh. Status is loading|ready|error. */
  const message = createMemo(() => ({
    ...dataPayload(),
    params: resolvedParams(),
    on: deep(frame.on),
    active: active() && !isFlipped(),
    type: "newsnext.widget.data",
    version: WIDGET_PROTOCOL_VERSION,
    widgetId: frame.widgetId,
    liveWidgetId: frame.liveWidgetId,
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
    <article ref={sortable.setNodeRef} class={`relative h-full min-h-0 select-none ${containerColor()}`}>
      <FlipAnimate
        rotate="y"
        flipped={isFlipped()}
        front={(
          <WidgetFace
            // Seed by stable Widget ID (not title) so renames keep the same avatar on both faces.
            avatarSeed={frame.widgetId}
            title={title()}
            metadata={frame.metadata}
            headerRef={isFlipped() ? undefined : sortable.setHandleRef}
            isFetching={dataQuery.isFetching}
            statusMessage={statusMessage()}
            actions={(
              <>
                {frame.hasData && (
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
              : frame.ui?.preset === "live-card"
                ? (<FeedImageProvider active={active()}><WidgetItemListContent color={color()} ui={frame.ui} title={title()} loading={isContentLoading()} onRefresh={dataQuery.refetch} queries={dataQuery.data?.queries ?? {}} /></FeedImageProvider>)
                : (
                    <>
                      <div class="size-full overflow-y-auto p-4">
                        <For each={mountView() ? [`${frame.url}:${frame.viewRevision}`] : []}>
                          {() => {
                            const elementRef = { current: null as HTMLIFrameElement | null }
                            onSettled(() => {
                              const element = elementRef.current
                              if (!element)
                                return
                              loadedRef.current = false
                              const unbind = bindWidgetSdk(element)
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
                                src={frame.url}
                                title={title()}
                                onLoad={() => {
                                  loadedRef.current = true
                                  // A reloaded view re-derives its own status and size from the payload we resend.
                                  setViewStatus(undefined)
                                  setViewHeight(undefined)
                                  postTheme()
                                  postData()
                                }}
                              />
                            )
                          }}
                        </For>
                      </div>
                      <WidgetPreviewBridge iframe={iframeElement()} active={active() && !isFlipped()} queries={dataPayload().queries} revision={dataPayload().refreshedAt ?? 0} title={title()} color={color()} />
                    </>
                  )}
          </WidgetFace>
        )}
        back={(
          <WidgetFace
            avatarSeed={frame.widgetId}
            title={previewTitle() || frame.title}
            metadata={{ ...frame.metadata, ...previewMetadata() }}
            headerRef={isFlipped() ? sortable.setHandleRef : undefined}
            back
            actions={(
              <>
                <DeleteWidgetButton liveWidgetId={frame.liveWidgetId} />
                <CardHeaderActionButton type="button" aria-label={i18n.t("widgetFront")} onClick={() => setIsFlipped(false)}>
                  <PhArrowCircleLeftDuotone />
                </CardHeaderActionButton>
              </>
            )}
          >
            <WidgetBoardSelect boardId={frame.boardId} liveWidgetId={frame.liveWidgetId} />
            <CardMetadataSettings
              metadata={{ ...frame.metadata, title: title(), color: color() }}
              onPreviewMetadataChange={setPreviewMetadata}
              onReset={async () => {
                await actions.liveWidget.configure({ liveWidgetId: frame.liveWidgetId, patch: { metadata: null } })
              }}
              onSave={async (metadata) => {
                await actions.liveWidget.configure({ liveWidgetId: frame.liveWidgetId, patch: { metadata: { ...frame.metadata, ...metadata } } })
              }}
            />
            <ParameterSettings params={frame.params} draftFeedParams={parameterState.draftParams} hasFeedParams={parameterState.hasParams} hasFeedParamChanges={parameterState.isDirty} feedParamValidation={parameterState.validation} onFeedParamChange={parameterState.updateDraftParam} onSaveFeedParams={() => saveParams(parameterState.getDraftParams())} onResetFeedParams={() => saveParams({})} onDiscardFeedParams={parameterState.discardDraftParams} />
            <dl class="space-y-4 text-sm">
              <div>
                <dt class="text-muted-foreground">{i18n.t("widgetDataStatus")}</dt>
                <dd class="mt-1" role="status">
                  {errorMessage() ?? i18n.t(!frame.hasData
                    ? "widgetViewOnly"
                    : dataQuery.isFetching
                      ? "widgetDataLoading"
                      : dataQuery.data ? "widgetDataReady" : "widgetDataEmpty")}
                </dd>
              </div>
              <div>
                <dt class="text-muted-foreground">{i18n.t("widgetDataFeeds")}</dt>
                <dd class="mt-1">
                  {frame.dataFiles.length > 0 && <span class="block">{frame.dataFiles.join(", ")}</span>}
                  {(frame.cardIds.length > 0 || frame.dataFiles.length === 0) && i18n.t("liveCardCount", { count: frame.cardIds.length })}
                </dd>
              </div>
              {frame.hasData && dataQuery.data?.refreshedAt !== undefined && (
                <div>
                  <dt class="text-muted-foreground">{i18n.t("widgetUpdatedAt")}</dt>
                  <dd class="mt-1"><RelativeTime date={dataQuery.data.refreshedAt} /></dd>
                </div>
              )}
            </dl>
          </WidgetFace>
        )}
      />
    </article>
  )
}
interface WidgetFaceProps {
  avatarSeed: string
  metadata?: WidgetMetadata
  title: string
  headerRef?: (element: HTMLDivElement | null) => void
  back?: boolean
  isFetching?: boolean
  statusMessage?: string
  actions: JSX.Element
  children: JSX.Element
}
function WidgetFace(props: WidgetFaceProps): JSX.Element {
  return (
    <CardShell header={<CardHeader avatarSeed={props.avatarSeed} title={props.title} sourceTitle={props.title} badge={props.metadata?.badge} desc={props.metadata?.desc} home={props.metadata?.home} dragHandleRef={props.headerRef} actions={props.actions} />}>
      {props.back ?? false
        ? <CardBackContent>{props.children}</CardBackContent>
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
function useNativeWidgetConnection() {
  const statusQuery = useDaemonStatus()
  const catalogQuery = useWidgetCatalog()
  return {
    get isLoading() {
      return statusQuery.isLoading || catalogQuery.isLoading
    },
    get catalogError() {
      return catalogQuery.error
    },
    get serverOrigin() {
      return statusQuery.data?.widgetServerOrigin
    },
    get state() {
      return statusQuery.data?.state
    },
    get entries() {
      return catalogQuery.data
    },
  }
}
interface LiveWidgetGridProps {
  boardId: string
  onReady?: () => void
  viewReady: boolean
}
export function LiveWidgetGrid(props: LiveWidgetGridProps) {
  const i18n = useI18n()
  const connection = useNativeWidgetConnection()
  const catalog = createMemo<WidgetCatalog>((previous) => {
    const error = connection.catalogError?.message
    const entries = connection.entries
    const origin = connection.serverOrigin
    try {
      return {
        error,
        widgets: parseWidgetCatalog(entries, origin),
      }
    } catch (error) {
      return {
        error: error instanceof Error ? error.message : "Invalid Widget catalog",
        widgets: previous?.widgets ?? [],
      }
    }
  })
  const connectionError = createMemo(() => catalog().error
    ? i18n.t("loadWidgetsFailed", { error: catalog().error! })
    : connection.state !== "connected" ? i18n.t("connectCliForWidgets") : undefined)
  const boards = storeBoards
  const board = createMemo(() => boards().find(candidate => candidate.id === props.boardId))
  // Read synchronously every render: tiny payload, and always current with
  // removals that happen between catalog updates.
  const appearanceSnapshots = createMemo(() => {
    void catalog()
    return readWidgetAppearanceSnapshots()
  })
  createEffect(() => [snapshot(deep(catalog().widgets))] as const, ([currentWidgets]) => {
    // Snapshot appearance on every catalog update so a removed definition
    // can still render name/color with a reason instead of disappearing.
    if (currentWidgets.length === 0)
      return
    rememberWidgetAppearances(currentWidgets)
  })
  // Board order is preserved: a removed definition renders its snapshot
  // placeholder in place instead of disappearing or jumping to the end.
  type GridItem = {
    kind: "widget"
    layout: WidgetLayoutSpan
    manifest: ReturnType<typeof catalog>["widgets"][number]
    minW: number
    placement: NonNullable<ReturnType<typeof board>>["nextLayer"]["liveWidgets"][number]
  } | {
    kind: "missing"
    layout: WidgetLayoutSpan
    liveWidgetId: string
    widgetId: string
  }
  const items = createMemo<GridItem[]>(() => {
    const manifestsById = new Map(catalog().widgets.map(widget => [widget.id, widget]))
    return (board()?.nextLayer.liveWidgets ?? []).map((placement) => {
      const manifest = manifestsById.get(placement.widgetId)
      if (!manifest) {
        return {
          kind: "missing",
          layout: {
            width: clampWidgetWidth(placement.layout.width),
            height: placement.layout.height,
          },
          liveWidgetId: placement.liveWidgetId,
          widgetId: placement.widgetId,
        } as const
      }
      const minW = clampWidgetWidth(manifest.minWidth)
      const layout: WidgetLayoutSpan = {
        width: Math.max(minW, clampWidgetWidth(placement.layout.width)),
        height: Math.max(manifest.minHeight, placement.layout.height),
      }
      return { kind: "widget" as const, layout, manifest, minW, placement } as const
    })
  })
  const itemsById = createMemo(() => new Map(items().map(item => [item.kind === "widget" ? item.placement.liveWidgetId : item.liveWidgetId, item])))
  const nodes = createMemo<SortableWidgetNode[]>(() => items().map((item) => {
    if (item.kind === "widget") {
      return {
        id: item.placement.liveWidgetId,
        w: item.layout.width,
        h: item.layout.height,
        minW: item.minW,
        minH: item.manifest.minHeight,
      }
    }
    return {
      id: item.liveWidgetId,
      w: item.layout.width,
      h: item.layout.height,
      minW: MIN_WIDGET_WIDTH,
      minH: 1,
    }
  }))
  const renderItem = (node: Accessor<SortableWidgetNode>, visibilityRef: LiveWidgetCardProps["visibilityRef"]) => {
    const item = createMemo<GridItem>(previous => itemsById().get(node().id) ?? previous!)
    const widget = createMemo(() => {
      const current = item()
      return current.kind === "widget" ? current : undefined
    })
    const cardIds = createMemo(() => {
      const scope = widget()?.placement.dataScope
      const ids = board()?.nowLayer.liveCards.map(card => card.cardId) ?? []
      return scope?.type === "cards" ? scope.cardIds.filter(id => ids.includes(id)) : ids
    })
    const missing = createMemo(() => {
      const current = item()
      return current.kind === "missing" ? current : undefined
    })
    return <>{widget() ? <LiveWidgetCard visibilityRef={visibilityRef} boardId={props.boardId} widgetId={widget()!.placement.widgetId} liveWidgetId={widget()!.placement.liveWidgetId} active={props.viewReady && connection.state === "connected"} connectionError={connectionError()} color={widget()!.manifest.color} cardIds={cardIds()} title={widget()!.manifest.title} url={widget()!.manifest.url} ui={widget()!.manifest.view} params={widget()!.manifest.params} paramsValue={widget()!.placement.patch?.params} metadata={widget()!.placement.patch?.metadata} dataRevision={widget()!.manifest.dataRevision} viewRevision={widget()!.manifest.viewRevision} dataFiles={widget()!.manifest.dataFiles} on={widget()!.manifest.on} hasData={widget()!.manifest.hasData} layout={widget()!.layout} /> : <MissingWidgetCard boardId={props.boardId} liveWidgetId={missing()!.liveWidgetId} widgetId={missing()!.widgetId} snapshot={appearanceSnapshots()[missing()!.widgetId]} />}</>
  }
  createEffect(() => [catalog().error, connection.isLoading, connection.serverOrigin, connection.state, props.onReady, items().length] as const, ([currentError, currentIsLoading, currentServerOrigin, currentState, currentOnReady, currentLength]) => {
    // Readiness comes from the manifest and grid mount only; widget data queries start after restoration and must not gate it.
    if (!currentIsLoading && (currentLength === 0 || currentState !== "connected" || !currentServerOrigin || currentError))
      currentOnReady?.()
  })
  return (
    <>
      {connection.isLoading
        ? null
        : !connection.serverOrigin || (connection.state !== "connected" && catalog().widgets.length === 0)
            ? <NextLayerMessage>{i18n.t("connectCliForWidgets")}</NextLayerMessage>
            : catalog().error && catalog().widgets.length === 0
              ? <NextLayerMessage>{i18n.t("loadWidgetsFailed", { error: catalog().error! })}</NextLayerMessage>
              : board()?.nextLayer.liveWidgets.length === 0
                ? <NextLayerMessage>{i18n.t("noLocalWidgets")}</NextLayerMessage>
                : items().length === 0
                  ? <NextLayerMessage>{i18n.t("widgetFilesUnavailable")}</NextLayerMessage>
                  : <SortableWidgetGrid onReady={props.onReady} nodes={nodes()} enabled={props.viewReady} label={i18n.t("nextLayerWidgets")} onMove={move => actions.nextLayer.moveWidget({ boardId: props.boardId, ...move })} onResize={size => actions.liveWidget.resize({ boardId: props.boardId, ...size })} renderItem={renderItem} />}
    </>
  )
}
function MissingWidgetCard(props: {
  boardId: string
  liveWidgetId: string
  widgetId: string
  snapshot: WidgetAppearanceSnapshot | undefined
}): JSX.Element {
  const i18n = useI18n()
  const sortable = useSortable({
    get id() {
      return props.liveWidgetId
    },
    get kind() {
      return "widget" as const
    },
    get boardId() {
      return props.boardId
    },
    get liveWidgetId() {
      return props.liveWidgetId
    },
    get enabled() {
      return false
    },
    get canDrag() {
      return canDragCardHeader
    },
    get onGenerateDragPreview() {
      return generateCardDragPreview
    },
  })
  const title = createMemo(() => props.snapshot?.title ?? props.widgetId)
  const color = createMemo(() => props.snapshot?.color ?? "slate")
  // A removed definition is an error: snapshot data must never render.
  return (
    <article ref={element => sortable.setNodeRef(element)} class={`relative h-full min-h-0 select-none ${color()}`}>
      <WidgetFace avatarSeed={props.widgetId} title={title()} headerRef={sortable.setHandleRef} actions={<DeleteWidgetButton liveWidgetId={props.liveWidgetId} />}>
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
