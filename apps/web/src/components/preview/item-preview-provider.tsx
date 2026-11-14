import type { HoverCardContextValue } from "@newsnext/ui/components/hover-card"
import type { JSX } from "@solidjs/web"
import type { ParentProps } from "solid-js"
import type { LiveCardIdentity } from "@/components/live-card/live-card-identity-context"
import type { RankingHistoryData, RankingHistoryFeed } from "@/lib/feed/ranking-history"
import type { PreviewRecord } from "@/lib/preview/preview-entry"
import type { NewsItem } from "@/types/feed"
import { HoverCard, HoverCardContent, HoverCardTrigger, useHoverCardContext } from "@newsnext/ui/components/hover-card"
import { overlayScrollbarsRef } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { Portal } from "@solidjs/web"
import { createContext, createEffect, createMemo, createSignal, deep, onSettled, useContext } from "solid-js"
import { FeedImageProvider } from "@/components/feed-image-provider"
import { LiveCardIdentityContext } from "@/components/live-card/live-card-identity-context"
import { ItemPreview, ItemPreviewDialog } from "@/components/preview/item-preview"
import { RelativeTime } from "@/hooks/use-relative-time"
import { fetchRankingHistory } from "@/lib/feed/ranking-history"
import { createPreviewEntryResolver } from "@/lib/preview/preview-entry"
import { useMarkItemRead } from "@/store/read-items"

export interface PreviewRect { x: number, y: number, width: number, height: number }
export interface ItemPreviewRequest {
  record: PreviewRecord
  identity: LiveCardIdentity
  source: HTMLElement
  items?: NewsItem[]
  index?: number
  rankingHistory?: RankingHistoryFeed
  annotationSuffix?: JSX.Element
  showTime?: boolean
  onOpen?: () => void
  onClose?: (item: NewsItem, origin?: DOMRect) => void
}
interface Selection { owner: object, request: ItemPreviewRequest }
interface ItemPreviewController {
  resolve: ReturnType<typeof createPreviewEntryResolver>
  hover: (owner: object, request: ItemPreviewRequest, rect: PreviewRect) => void
  open: (owner: object, request: ItemPreviewRequest) => void
  leave: (owner: object) => void
  closeHover: (owner: object) => void
  dismiss: (owner: object) => void
  isExpanded: (owner: object) => boolean
  registerFrame: (frame: HTMLIFrameElement, listener: (event: MessageEvent<unknown>) => void) => () => void
}
const ItemPreviewContext = createContext<ItemPreviewController | null>(null)
export function useItemPreview(): ItemPreviewController {
  const preview = useContext(ItemPreviewContext)
  if (!preview) throw new Error("ItemPreviewProvider is missing")
  return preview
}
function PreviewAnchor(props: { onReady: (context: HoverCardContextValue, anchor: HTMLElement) => void }) {
  const context = useHoverCardContext()
  let anchor: HTMLElement | undefined
  onSettled(() => {
    if (anchor) props.onReady(context, anchor)
  })
  return <Portal><HoverCardTrigger as="span" ref={element => anchor = element} aria-hidden="true" role="presentation" tabindex={-1} class="pointer-events-none fixed" style={{ left: "0", top: "0", width: "0", height: "0" }} /></Portal>
}

/** One hover surface, one dialog, and one set of document listeners per app root. */
export function ItemPreviewProvider(props: ParentProps) {
  const resolveEntry = createPreviewEntryResolver()
  const markRead = useMarkItemRead()
  // Pending intent is imperative: Solid 2 signal writes commit after the event.
  // Opening in the same event must use the exact selection just submitted.
  let selection: Selection | undefined
  const [displayedSelection, setDisplayedSelection] = createSignal<Selection>()
  const [record, setRecord] = createSignal<PreviewRecord>()
  const [open, setOpen] = createSignal(false)
  const [expanded, setExpanded] = createSignal(false)
  const [hasHovered, setHasHovered] = createSignal(false)
  const [hasExpanded, setHasExpanded] = createSignal(false)
  const [index, setIndex] = createSignal(0)
  const [pictureIndex, setPictureIndex] = createSignal(0)
  const [history, setHistory] = createSignal<RankingHistoryData & { url: string }>()
  const frameListeners = new Map<Window, (event: MessageEvent<unknown>) => void>()
  let context: HoverCardContextValue | undefined
  let anchor: HTMLElement | undefined
  const item = createMemo<NewsItem>(() => record()?.item ?? { title: [""], url: "" })
  const identity = {
    get title() {
      return record()?.metadata?.title ?? displayedSelection()?.request.identity.title ?? []
    },
    get color() {
      return displayedSelection()?.request.identity.color ?? "red" as const
    },
    get icon() {
      return record()?.metadata?.icon ?? displayedSelection()?.request.identity.icon
    },
    get badge() {
      return displayedSelection()?.request.identity.badge
    },
    get collection() {
      return record()?.metadata ?? displayedSelection()?.request.identity.collection
    },
  }
  const closeHover = () => {
    context?.close()
    setOpen(false)
  }
  const select = (owner: object, request: ItemPreviewRequest) => {
    const previous = selection
    const changed = previous?.owner !== owner || previous.request.record !== request.record
    if (changed) {
      closeHover()
    }
    selection = { owner, request }
    return changed
  }
  // Keep the closing surface's content until the next hover intent actually
  // opens. Selecting an adjacent trigger must not replace a fading preview.
  const activate = (resetPictures = false) => {
    const current = selection
    if (!current) return
    if (record() !== current.request.record || resetPictures) {
      setPictureIndex(0)
      setHistory(undefined)
    }
    setDisplayedSelection(current)
    setRecord(current.request.record)
    setIndex(current.request.index ?? 0)
  }
  const expand = () => {
    const current = selection
    if (!current) return
    activate(true)
    closeHover()
    current.request.onOpen?.()
    setHasExpanded(true)
    current.request.source.focus({ preventScroll: true })
    setExpanded(true)
    markRead(current.request.record.item.url)
  }
  const navigate = (nextIndex: number) => {
    const current = displayedSelection()
    const next = current?.request.items?.[nextIndex]
    if (!current || !next) return
    const resolved = resolveEntry({ value: next, feedId: current.request.record.feedId })
    if (!resolved) return
    setRecord(resolved)
    setIndex(nextIndex)
    setPictureIndex(0)
    setHistory(undefined)
    markRead(resolved.item.url)
  }
  const controller: ItemPreviewController = {
    resolve: resolveEntry,
    hover(owner, request, rect) {
      if (expanded() || !anchor || !context) return
      const changed = select(owner, request)
      Object.assign(anchor.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` })
      context.cancelClosing()
      if (changed || !context.isOpen()) context.openWithDelay()
    },
    open(owner, request) {
      select(owner, request)
      expand()
    },
    leave(owner) {
      if (selection?.owner !== owner || expanded()) return
      context?.cancelOpening()
      if (context?.isOpen()) context.closeWithDelay()
      else closeHover()
    },
    closeHover(owner) {
      if (selection?.owner === owner) closeHover()
    },
    dismiss(owner) {
      if (selection?.owner !== owner) return
      closeHover()
      setExpanded(false)
      selection = undefined
      // Source disposal invalidates callbacks and navigation arrays as well as
      // geometry. Do not retain an unmounted card through the global host.
      setDisplayedSelection(undefined)
      setRecord(undefined)
    },
    isExpanded: owner => selection?.owner === owner && expanded(),
    registerFrame(frame, listener) {
      const source = frame.contentWindow
      if (!source) return () => {}
      frameListeners.set(source, listener)
      return () => {
        if (frameListeners.get(source) === listener) frameListeners.delete(source)
      }
    },
  }
  createEffect(() => {
    const ranking = displayedSelection()?.request.rankingHistory
    return [open() || expanded() ? item().url : undefined, ranking?.cardId, ranking?.feedVersion, ranking?.params === undefined ? undefined : deep(ranking.params), item().id] as const
  }, ([url, cardId, feedVersion, params, id]) => {
    if (!url || !cardId || feedVersion === undefined || !params) return
    const controller = new AbortController()
    void fetchRankingHistory({ url, cardId, feedVersion, params, ...(id ? { id } : {}) }, controller.signal).then((positions) => {
      if (!controller.signal.aborted) setHistory({ url, positions, queriedAt: Date.now() })
    }).catch(() => undefined)
    return () => {
      controller.abort()
    }
  })
  const annotation = createMemo(() => {
    const current = displayedSelection()?.request
    if (current?.showTime && item().publishedAt !== undefined) return <RelativeTime date={item().publishedAt!} />
    return index() === (current?.index ?? 0) ? current?.annotationSuffix : undefined
  })
  onSettled(() => {
    const receive = (event: MessageEvent<unknown>) => {
      if (event.source) frameListeners.get(event.source as Window)?.(event)
    }
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && context?.isTargetOnHoverCard(event.target)) return
      closeHover()
    }
    const onHidden = () => {
      if (document.hidden) closeHover()
    }
    window.addEventListener("message", receive)
    window.addEventListener("scroll", onScroll, true)
    window.addEventListener("resize", closeHover)
    window.addEventListener("blur", closeHover)
    document.addEventListener("visibilitychange", onHidden)
    document.documentElement.addEventListener("pointerleave", closeHover)
    return () => {
      window.removeEventListener("message", receive)
      window.removeEventListener("scroll", onScroll, true)
      window.removeEventListener("resize", closeHover)
      window.removeEventListener("blur", closeHover)
      document.removeEventListener("visibilitychange", onHidden)
      document.documentElement.removeEventListener("pointerleave", closeHover)
      frameListeners.clear()
    }
  })
  return (
    <ItemPreviewContext value={controller}>
      {props.children}
      <FeedImageProvider feedId={record()?.feedId} active={open() || expanded()}>
        <LiveCardIdentityContext value={identity}>
          <HoverCard
            overlap
            fitViewport
            overflowPadding={16}
            open={open()}
            onOpenChange={(value) => {
              if (value) {
                activate()
                setHasHovered(true)
              }
              setOpen(value)
            }}
          >
            <PreviewAnchor onReady={(value, element) => {
              context = value
              anchor = element
            }}
            />
            {hasHovered() && record() && (
              <HoverCardContent ref={overlayScrollbarsRef()} class={`max-h-[min(24rem,var(--kb-popper-content-available-height,24rem))] max-w-[min(calc(100dvw-2rem),var(--kb-popper-content-available-width,18rem))] gap-2 overflow-y-auto ${identity.color}`}>
                <ItemPreview item={item()} rankingHistory={history()?.url === item().url ? history() : undefined} currentPosition={displayedSelection()?.request.index === undefined ? undefined : index() + 1} pictureIndex={pictureIndex()} onPictureIndexChange={setPictureIndex} onOpen={expand} />
              </HoverCardContent>
            )}
          </HoverCard>
          {hasExpanded() && record() && (
            <ItemPreviewDialog
              item={item()}
              rankingHistory={history()?.url === item().url ? history() : undefined}
              currentPosition={displayedSelection()?.request.index === undefined ? undefined : index() + 1}
              open={expanded()}
              index={pictureIndex()}
              onIndexChange={setPictureIndex}
              annotationSuffix={annotation()}
              onPreviousItem={displayedSelection()?.request.items && index() > 0 ? () => navigate(index() - 1) : undefined}
              onNextItem={index() + 1 < (displayedSelection()?.request.items?.length ?? 0) ? () => navigate(index() + 1) : undefined}
              onClose={(origin) => {
                setExpanded(false)
                const current = displayedSelection()
                if (current?.request.source.isConnected) current.request.onClose?.(item(), origin)
              }}
            />
          )}
        </LiveCardIdentityContext>
      </FeedImageProvider>
    </ItemPreviewContext>
  )
}
