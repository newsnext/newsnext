import type { JSX } from "@solidjs/web"
import type { ParentProps } from "solid-js"
import type { CardDisplayIdentity } from "@/components/card-shell/card-identity"
import type { CardRow } from "@/lib/feed/item-layout"
import type { RankingHistoryData, RankingHistoryFeed } from "@/lib/feed/ranking-history"
import type { PreviewRecord } from "@/lib/preview/preview-entry"
import type { NewsItem } from "@/types/feed"
import { HoverCard, HoverCardContent } from "@newsnext/ui/components/hover-card"
import { createContext, createEffect, createMemo, createSignal, deep, onSettled, untrack, useContext } from "solid-js"
import { FeedImageProvider } from "@/components/feed-image-provider"
import { CardIdentityContext } from "@/components/card-shell/card-identity"
import { ItemPreview, ItemPreviewDialog } from "@/components/preview/item-preview"
import { RelativeTime } from "@/hooks/use-relative-time"
import { fetchRankingHistory } from "@/lib/feed/ranking-history"
import { createPreviewEntryResolver } from "@/lib/preview/preview-entry"
import { itemReadIdentity } from "@/lib/read-items"
import { useMarkItemRead } from "@/store/read-items"

interface PreviewRect { x: number, y: number, width: number, height: number }
interface ItemPreviewRequest {
  row?: CardRow
  items?: () => CardRow[] | undefined
  index?: number
  record: PreviewRecord
  identity: CardDisplayIdentity
  source: HTMLElement
  rankingHistory?: RankingHistoryFeed
  annotationSuffix?: JSX.Element
  showTime?: boolean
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
const QUICK_REOPEN_MS = 300
export function useItemPreview(): ItemPreviewController {
  const preview = useContext(ItemPreviewContext)
  if (!preview) throw new Error("ItemPreviewProvider is missing")
  return preview
}
/** One hover surface, one dialog, and one set of document listeners per app root. */
export function ItemPreviewProvider(props: ParentProps) {
  const resolveEntry = createPreviewEntryResolver()
  const markRead = useMarkItemRead()
  // Pending intent is imperative: Solid 2 signal writes commit after the event.
  // Opening in the same event must use the exact selection just submitted.
  let selection: Selection | undefined
  let hoverVisible = false
  let quickReopenUntil = 0
  const [displayedSelection, setDisplayedSelection] = createSignal<Selection>()
  const [record, setRecord] = createSignal<PreviewRecord>()
  const [row, setRow] = createSignal<CardRow>()
  const [open, setOpen] = createSignal(false)
  const [hoverRect, setHoverRect] = createSignal<PreviewRect>()
  const [expanded, setExpanded] = createSignal(false)
  const [hasHovered, setHasHovered] = createSignal(false)
  const [hasExpanded, setHasExpanded] = createSignal(false)
  const [index, setIndex] = createSignal(0)
  const [pictureIndex, setPictureIndex] = createSignal(0)
  const [history, setHistory] = createSignal<RankingHistoryData & { url: string }>()
  const frameListeners = new Map<Window, (event: MessageEvent<unknown>) => void>()
  let openTimer: ReturnType<typeof setTimeout> | undefined
  let closeTimer: ReturnType<typeof setTimeout> | undefined
  let hoverContent: HTMLDivElement | undefined
  let hoverViewport: HTMLDivElement | undefined
  const anchor = createMemo(() => {
    const rect = hoverRect()
    return rect ? { getBoundingClientRect: () => rect } : undefined
  })
  const cancelOpening = () => {
    clearTimeout(openTimer)
    openTimer = undefined
  }
  const cancelClosing = () => {
    clearTimeout(closeTimer)
    closeTimer = undefined
  }
  const item = createMemo<NewsItem>(() => record()?.item ?? { title: [""], url: "" })
  const identity: CardDisplayIdentity = {
    get title() {
      return record()?.metadata?.title ?? displayedSelection()?.request.identity.title ?? []
    },
    get color() {
      return displayedSelection()?.request.identity.color ?? "red" as const
    },
    get avatarSeed() {
      return record()?.metadata ? undefined : displayedSelection()?.request.identity.avatarSeed
    },
    get icon() {
      return record()?.metadata?.icon ?? displayedSelection()?.request.identity.icon
    },
    get appOwnedIcon() {
      return !record()?.metadata?.icon && displayedSelection()?.request.identity.appOwnedIcon
    },
    get badge() {
      return displayedSelection()?.request.identity.badge
    },
    get collection() {
      return record()?.metadata ?? displayedSelection()?.request.identity.collection
    },
  }
  const closeHover = () => {
    cancelOpening()
    cancelClosing()
    hoverVisible = false
    quickReopenUntil = 0
    setOpen(false)
  }
  const select = (owner: object, request: ItemPreviewRequest) => {
    const previous = selection
    const changed = previous?.owner !== owner || previous.request.record !== request.record
    selection = { owner, request }
    return changed
  }
  // Closed surfaces retain their content through exit. An open surface switches
  // entries in place without replaying the hover delay or presence animation.
  const activate = (resetPictures = false) => {
    const current = selection
    if (!current) return
    if (record() !== current.request.record || resetPictures) {
      setPictureIndex(0)
      setHistory(undefined)
      if (hoverViewport) hoverViewport.scrollTop = 0
    }
    setDisplayedSelection(current)
    setRecord(current.request.record)
    setRow(current.request.row)
    setIndex(current.request.index ?? 0)
  }
  const changeHoverOpen = (value: boolean) => {
    if (value) {
      activate()
      setHasHovered(true)
      quickReopenUntil = 0
    } else if (hoverVisible) {
      quickReopenUntil = performance.now() + QUICK_REOPEN_MS
    }
    hoverVisible = value
    setOpen(value)
  }
  const closeWithDelay = () => {
    if (hoverVisible && closeTimer === undefined) {
      closeTimer = setTimeout(() => {
        closeTimer = undefined
        changeHoverOpen(false)
      }, 100)
    }
  }
  const expand = () => {
    const current = selection
    if (!current) return
    activate(true)
    closeHover()
    setHasExpanded(true)
    current.request.source.focus({ preventScroll: true })
    setExpanded(true)
    markRead(itemReadIdentity(current.request.record.feedId, current.request.record.item))
  }
  const items = createMemo(() => displayedSelection()?.request.items?.())
  const navigate = (nextIndex: number) => {
    const current = displayedSelection()
    const next = items()?.[nextIndex]
    if (!current || !next) return
    const resolved = resolveEntry(next)
    if (!resolved) return
    setRecord(resolved)
    setRow(next)
    setIndex(nextIndex)
    setPictureIndex(0)
    setHistory(undefined)
    markRead(itemReadIdentity(resolved.feedId, resolved.item))
  }
  const controller: ItemPreviewController = {
    resolve: resolveEntry,
    hover(owner, request, rect) {
      if (expanded()) return
      const changed = select(owner, request)
      setHoverRect(rect)
      cancelClosing()
      if (hoverVisible) {
        if (changed) activate()
      } else if (performance.now() < quickReopenUntil) {
        cancelOpening()
        changeHoverOpen(true)
      } else {
        if (changed) cancelOpening()
        openTimer ??= setTimeout(() => {
          openTimer = undefined
          changeHoverOpen(true)
        }, 300)
      }
    },
    open(owner, request) {
      select(owner, request)
      expand()
    },
    leave(owner) {
      if (selection?.owner !== owner || expanded()) return
      cancelOpening()
      if (!hoverContent?.contains(document.activeElement)) closeWithDelay()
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
      setRow(undefined)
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
  // Keep the open article intact while navigation follows the visible rows.
  createEffect(items, next => untrack(() => {
    if (!selection || displayedSelection() !== selection || !next) return
    const key = row()?.rowKey
    const nextIndex = next[index()]?.rowKey === key ? index() : next.findIndex(entry => entry.rowKey === key)
    if (nextIndex < 0) return controller.dismiss(selection.owner)
    setRow(next[nextIndex])
    setIndex(nextIndex)
  }))
  const ranking = createMemo(() => row()?.primary ? displayedSelection()?.request.rankingHistory : undefined)
  const position = () => ranking() ? row()?.position : undefined
  createEffect(() => {
    const feed = ranking()
    return [open() || expanded() ? item().url : undefined, feed?.cardId, feed?.feedVersion, feed?.params === undefined ? undefined : deep(feed.params), item().id] as const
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
  const currentHistory = () => history()?.url === item().url ? history() : undefined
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
      if (event.target instanceof Node && hoverContent?.contains(event.target)) return
      closeHover()
    }
    const onHidden = () => {
      if (document.hidden) closeHover()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing && event.keyCode !== 229) closeHover()
    }
    const onPointerMove = (event: PointerEvent) => {
      if (!hoverVisible || !hoverContent || hoverContent.contains(document.activeElement)) return
      const source = hoverRect()
      if (!source) return
      const content = hoverContent.getBoundingClientRect()
      // Fill the short gap between the source rectangle and the positioned popup.
      const { clientX: x, clientY: y } = event
      if (x >= Math.min(source.x, content.left) && x <= Math.max(source.x + source.width, content.right)
        && y >= Math.min(source.y, content.top) && y <= Math.max(source.y + source.height, content.bottom))
        cancelClosing()
      else
        closeWithDelay()
    }
    document.addEventListener("pointermove", onPointerMove)
    window.addEventListener("message", receive)
    window.addEventListener("scroll", onScroll, true)
    window.addEventListener("resize", closeHover)
    window.addEventListener("blur", closeHover)
    document.addEventListener("visibilitychange", onHidden)
    document.addEventListener("keydown", onKeyDown, true)
    document.documentElement.addEventListener("pointerleave", closeHover)
    return () => {
      window.removeEventListener("message", receive)
      window.removeEventListener("scroll", onScroll, true)
      window.removeEventListener("resize", closeHover)
      window.removeEventListener("blur", closeHover)
      document.removeEventListener("visibilitychange", onHidden)
      document.removeEventListener("keydown", onKeyDown, true)
      document.removeEventListener("pointermove", onPointerMove)
      cancelOpening()
      cancelClosing()
      document.documentElement.removeEventListener("pointerleave", closeHover)
      frameListeners.clear()
    }
  })
  return (
    <ItemPreviewContext value={controller}>
      {props.children}
      <FeedImageProvider feedId={record()?.feedId} browserConnectionId={record()?.browserConnectionId} active={open() || expanded()}>
        <CardIdentityContext value={identity}>
          <HoverCard
            open={open()}
            onOpenChange={(value) => {
              if (!value) closeHover()
            }}
          >
            {hasHovered() && record() && (
              <HoverCardContent ref={element => hoverContent = element} viewportRef={element => hoverViewport = element} anchor={anchor()} collisionPadding={16} onPointerEnter={cancelClosing} onPointerLeave={closeWithDelay} class={`max-h-[min(24rem,var(--available-height,24rem))] max-w-[min(calc(100dvw-2rem),var(--available-width,18rem),18rem)] ${identity.color} ${expanded() ? "invisible transition-none" : ""}`}>
                <ItemPreview item={item()} position={position()} rankingHistory={currentHistory()} pictureIndex={pictureIndex()} onPictureIndexChange={setPictureIndex} onOpen={expand} />
              </HoverCardContent>
            )}
          </HoverCard>
          {hasExpanded() && record() && (
            <ItemPreviewDialog
              item={item()}
              position={position()}
              rankingHistory={currentHistory()}
              open={expanded()}
              index={pictureIndex()}
              onIndexChange={setPictureIndex}
              annotationSuffix={annotation()}
              onPreviousItem={items() && index() > 0 ? () => navigate(index() - 1) : undefined}
              onNextItem={index() + 1 < (items()?.length ?? 0) ? () => navigate(index() + 1) : undefined}
              onClose={() => setExpanded(false)}
            />
          )}
        </CardIdentityContext>
      </FeedImageProvider>
    </ItemPreviewContext>
  )
}
