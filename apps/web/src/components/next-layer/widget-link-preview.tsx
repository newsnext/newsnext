import type { Color, FeedMetadata, FeedTitle } from "@newsnext/sdk/models"
import type { HoverCardContextValue } from "@newsnext/ui/components/hover-card"
import type { WidgetLinkPreviewMessage } from "@/lib/widget/widget-host"
import type { NewsItem } from "@/types/feed"
import { validateNewsItems } from "@newsnext/source-engine/loaders/result"
import { HoverCard, HoverCardContent, HoverCardTrigger, useHoverCardContext } from "@newsnext/ui/components/hover-card"
import { overlayScrollbarsRef } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { Portal } from "@solidjs/web"
import { createEffect, createMemo, createSignal, onSettled } from "solid-js"
import { FeedImageProvider } from "@/components/feed-image-provider"
import { LiveCardIdentityContext } from "@/components/live-card/live-card-identity-context"
import { NewsItemPreview, NewsItemPreviewDialog } from "@/components/live-card/news-item-preview"
import { displayQuery } from "@/lib/display-query"
import { createDaemonClient } from "@/lib/widget/sdk-client"
import { isWidgetLinkPreview } from "@/lib/widget/widget-host"
import { useMarkItemRead } from "@/store/read-items"

type LinkTarget = Extract<WidgetLinkPreviewMessage, { action: "enter" }>
interface PreviewRecord { item: NewsItem, metadata?: FeedMetadata, feedId?: string }
const client = createDaemonClient()

/** Return an exact URL match, scoped to this placement; never load a Feed or website. */
export async function loadWidgetLinkPreview(target: Pick<LinkTarget, "url" | "title">, cardIds: string[], signal: AbortSignal): Promise<PreviewRecord | null> {
  if (!cardIds.length) return null
  const title = target.title.trim()
  for (const keyword of new Set([title, title.split(/[·\s]/)[0]!.slice(0, 48)])) {
    let cursor: string | undefined
    const cursors = new Set<string>()
    do {
      const page = await client.history.latest({ keyword, cardIds, limit: 50, cursor }, { signal })
      const match = page.items.find(entry => entry.value.url === target.url)
      if (match) {
        const item = validateNewsItems([match.value])[0]!
        return { item, metadata: match.metadata as FeedMetadata, feedId: match.feedId }
      }
      if (!page.hasMore || !page.nextCursor || cursors.has(page.nextCursor)) break
      cursors.add(page.nextCursor)
      cursor = page.nextCursor
    } while (!signal.aborted)
    if (signal.aborted) return null
  }
  return null
}

export function widgetPreviewRect(iframe: HTMLIFrameElement, rect: LinkTarget["rect"]) {
  const frame = iframe.getBoundingClientRect()
  const scaleX = frame.width / (iframe.clientWidth || frame.width)
  const scaleY = frame.height / (iframe.clientHeight || frame.height)
  const left = Math.max(0, rect.x)
  const top = Math.max(0, rect.y)
  const right = Math.min(iframe.clientWidth || frame.width, rect.x + rect.width)
  const bottom = Math.min(iframe.clientHeight || frame.height, rect.y + rect.height)
  if (right <= left || bottom <= top || !frame.width || !frame.height) return undefined
  return { x: frame.left + left * scaleX, y: frame.top + top * scaleY, width: (right - left) * scaleX, height: (bottom - top) * scaleY }
}
interface PreviewProps {
  iframe?: HTMLIFrameElement
  active: boolean
  cardIds: string[]
  title: string
  color: Color
}
function PreviewAnchor(props: PreviewProps & { target?: LinkTarget, setTarget: (target: LinkTarget) => void, expanded: boolean, onContext: (context: HoverCardContextValue) => void }) {
  const context = useHoverCardContext()
  let anchor: HTMLElement | undefined
  onSettled(() => {
    props.onContext(context)
  })
  createEffect(() => [props.iframe, props.active] as const, ([iframe, active]) => {
    if (!iframe || !active) {
      context.close()
      return
    }
    const dismiss = () => context.close()
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && context.isTargetOnHoverCard(event.target)) return
      dismiss()
    }
    const listener = (event: MessageEvent<unknown>) => {
      if (!iframe.contentWindow || event.source !== iframe.contentWindow || !isWidgetLinkPreview(event.data)) return
      const message = event.data
      if (message.action === "dismiss") {
        context.close()
        return
      }
      if (props.expanded) return
      if (message.action === "leave") {
        context.cancelOpening()
        context.closeWithDelay()
        return
      }
      if (message.action !== "enter") return
      const rect = widgetPreviewRect(iframe, message.rect)
      if (!rect || !anchor) {
        context.close()
        return
      }
      if (props.target?.url !== message.url) context.close()
      // A real host element gives the existing hover safe-area code the same
      // geometry as the link inside the sandboxed document.
      Object.assign(anchor.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` })
      props.setTarget(message)
      context.cancelClosing()
      context.openWithDelay()
    }
    iframe.addEventListener("load", dismiss)
    window.addEventListener("message", listener)
    window.addEventListener("scroll", onScroll, true)
    window.addEventListener("resize", dismiss)
    return () => {
      iframe.removeEventListener("load", dismiss)
      window.removeEventListener("message", listener)
      window.removeEventListener("scroll", onScroll, true)
      window.removeEventListener("resize", dismiss)
      context.close()
    }
  })
  return <Portal><HoverCardTrigger as="span" ref={element => anchor = element} aria-hidden="true" role="presentation" tabindex={-1} class="pointer-events-none fixed" style={{ left: "0", top: "0", width: "0", height: "0" }} /></Portal>
}

export function WidgetLinkPreview(props: PreviewProps) {
  const [target, setTarget] = createSignal<LinkTarget>()
  const [open, setOpen] = createSignal(false)
  const [expanded, setExpanded] = createSignal(false)
  const [pictureIndex, setPictureIndex] = createSignal(0)
  const [hasOpened, setHasOpened] = createSignal(false)
  let context: HoverCardContextValue | undefined
  const markRead = useMarkItemRead()
  const query = displayQuery(() => {
    const selected = target()
    const cardIds = [...props.cardIds].sort()
    return {
      queryKey: ["widget-link-preview", cardIds, selected?.url, selected?.title],
      queryFn: ({ signal }) => loadWidgetLinkPreview(selected!, cardIds, signal),
      enabled: props.active && Boolean(selected) && (open() || expanded()),
      staleTime: 60000,
      retry: false,
    }
  })
  const item = createMemo<NewsItem>(() => query.data?.item ?? { title: [target()?.title ?? ""], url: target()?.url ?? "" })
  const identity = {
    get title(): FeedTitle {
      return query.data?.metadata?.title ?? [props.title]
    },
    get color() {
      return props.color
    },
    get icon() {
      return query.data?.metadata?.icon
    },
    get collection() {
      return query.data?.metadata
    },
  }
  const expand = () => {
    setExpanded(true)
    context?.close()
    markRead(item().url)
  }
  createEffect(() => props.active, (active) => {
    if (!active) {
      setExpanded(false)
      context?.close()
    }
  })
  return (
    <FeedImageProvider feedId={query.data?.feedId} active={props.active && (open() || expanded())}>
      <LiveCardIdentityContext value={identity}>
        <HoverCard
          overlap
          fitViewport
          overflowPadding={16}
          open={open()}
          onOpenChange={(value) => {
            if (value) setHasOpened(true)
            setOpen(value)
          }}
        >
          <PreviewAnchor
            {...props}
            target={target()}
            setTarget={(value) => {
              setPictureIndex(0)
              setTarget(value)
            }}
            expanded={expanded()}
            onContext={value => context = value}
          />
          {hasOpened() && (
            <HoverCardContent ref={overlayScrollbarsRef()} class="max-h-[min(24rem,var(--kb-popper-content-available-height,24rem))] max-w-[min(calc(100dvw-2rem),var(--kb-popper-content-available-width,18rem))] gap-2 overflow-y-auto">
              <NewsItemPreview item={item()} pictureIndex={pictureIndex()} onPictureIndexChange={setPictureIndex} onOpen={expand} />
            </HoverCardContent>
          )}
        </HoverCard>
        {expanded() && <NewsItemPreviewDialog item={item()} open={expanded()} index={pictureIndex()} onIndexChange={setPictureIndex} onClose={() => setExpanded(false)} />}
      </LiveCardIdentityContext>
    </FeedImageProvider>
  )
}
