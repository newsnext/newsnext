import type { JSX } from "@solidjs/web"
import type { RankingHistoryFeed } from "@/lib/feed/ranking-history"
import type { NewsItem } from "@/types/feed"
import { ImageRequestContext } from "@newsnext/ui/hooks/use-proxied-image"
import { cn } from "@newsnext/ui/lib/utils"
import { createEffect, createMemo, onSettled, useContext } from "solid-js"
import { useItemPreview } from "@/components/preview/item-preview-provider"
import { useI18n } from "@/hooks/use-i18n"
import { createCardPresentation } from "@/lib/feed/card-presentation"
import { itemReadIdentity } from "@/lib/read-items"
import { useItemRead } from "@/store/read-items"
import { shortcutSettings as storeShortcutSettings } from "@/store/settings"
import { useLiveCardIdentity } from "./live-card-identity-context"
import { animateNewsItemReturn } from "./news-item-animation"
import { NewsItemAnnotation, SemanticImage } from "./news-item-annotation"

interface NewsItemLinkProps {
  item: NewsItem
  class?: string
  children: JSX.Element
  annotationSuffix?: JSX.Element
  previewItems?: NewsItem[]
  previewIndex?: number
  showPreviewTime?: boolean
  rankingHistory?: RankingHistoryFeed
}
export function NewsItemLink(props: NewsItemLinkProps): JSX.Element {
  const i18n = useI18n()
  const preview = useItemPreview()
  const identity = useLiveCardIdentity()
  const images = useContext(ImageRequestContext)
  const readIdentity = createMemo(() => itemReadIdentity(images.feedId, props.item))
  const itemRead = useItemRead(readIdentity)
  const owner = {}
  const spacePreviewAvailable = createMemo(() => storeShortcutSettings().toggleNextLayer !== "Space")
  const entry = createMemo(() => ({ value: props.item, feedId: images.feedId }))
  const itemLinkRef = { current: null as HTMLAnchorElement | null }
  const entranceAnimationsRef = { current: [] as Animation[] }
  const cancelAnimations = () => entranceAnimationsRef.current.forEach(animation => animation.cancel())
  const request = () => {
    const record = preview.resolve(entry())
    const source = itemLinkRef.current
    if (!record || !source) return
    return {
      record,
      identity: { title: identity.title, color: identity.color, icon: identity.icon, badge: identity.badge, collection: identity.collection },
      source,
      items: props.previewItems,
      index: props.previewIndex ?? 0,
      rankingHistory: props.rankingHistory,
      annotationSuffix: props.annotationSuffix,
      showTime: props.showPreviewTime,
      onOpen: cancelAnimations,
      onClose(item: NewsItem, origin?: DOMRect) {
        cancelAnimations()
        const link = item.url === props.item.url
          ? itemLinkRef.current
          : itemLinkRef.current?.closest("[data-live-card-id]")?.querySelector<HTMLAnchorElement>(`a[data-news-item][href="${CSS.escape(item.url)}"]`)
        const content = link?.querySelector<HTMLElement>("[data-news-item-content]")
        if (content && origin) entranceAnimationsRef.current = animateNewsItemReturn(content, origin)
      },
    }
  }
  const openDialog = () => {
    const current = request()
    if (!current) return
    preview.open(owner, current)
  }
  createEffect(() => [props.item.url, images.active] as const, ([url, active], previous) => {
    if (active === false || (previous && previous[0] !== url)) preview.dismiss(owner)
  })
  onSettled(() => () => {
    cancelAnimations()
    preview.dismiss(owner)
  })
  return (
    <a
      ref={element => itemLinkRef.current = element}
      data-news-item
      href={props.item.url}
      tabindex={0}
      target="_blank"
      rel="noreferrer"
      data-read={itemRead.read() ? "true" : undefined}
      onClick={(event) => {
        if (!event.defaultPrevented && event.button === 0) itemRead.mark(readIdentity())
      }}
      onAuxClick={(event) => {
        if (!event.defaultPrevented && event.button === 1) itemRead.mark(readIdentity())
      }}
      aria-keyshortcuts={spacePreviewAvailable() ? "Space" : undefined}
      title={spacePreviewAvailable() ? `${i18n.t("newsItemPreviewTitle")} (Space)` : undefined}
      onKeyDown={(event) => {
        if (!spacePreviewAvailable() || event.key !== " " || event.isComposing || event.keyCode === 229
          || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
          return
        }
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat) openDialog()
      }}
      class={cn("relative select-none data-[read=true]:text-neutral-500 dark:data-[read=true]:text-neutral-400 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-theme-400", props.class)}
    >
      {props.children}
      <span
        data-preview-trigger
        aria-hidden="true"
        role="presentation"
        class="absolute inset-y-0 left-0 w-1/2"
        onPointerEnter={(event) => {
          if (event.pointerType === "touch" || event.defaultPrevented) return
          const current = request()
          if (current) preview.hover(owner, current, event.currentTarget.getBoundingClientRect())
        }}
        onPointerLeave={(event) => {
          if (event.pointerType !== "touch") preview.leave(owner)
        }}
      />
    </a>
  )
}
interface NewsItemSummaryProps {
  item: NewsItem
  annotationSuffix?: JSX.Element
}
export function NewsItemSummary(props: NewsItemSummaryProps) {
  const identity = useLiveCardIdentity()
  const presentation = createMemo(() => createCardPresentation({ item: props.item, card: identity }))
  return (
    <span data-news-item-content class="min-w-0 flex-1 overflow-hidden text-base max-h-[3lh]">
      {/* WebKit needs the inline form for stable baselines; Chromium keeps the block form. */}
      <span class="w-full line-clamp-3 max-h-[3lh] supports-[font:-apple-system-body]:[display:-webkit-inline-box]">
        {presentation().icon && (<SemanticImage picture={presentation().icon!} class="mr-1 rounded align-[-0.125em]" />)}
        <span data-news-item-title class="mr-1">
          {presentation().title}
        </span>
        <NewsItemAnnotation mark={presentation().mark} stats={presentation().stats} annotation={presentation().annotation} annotationSuffix={props.annotationSuffix} />
      </span>
    </span>
  )
}
