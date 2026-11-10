import type { JSX } from "@solidjs/web"
import type { RankingHistoryData, RankingHistoryFeed } from "@/lib/feed/ranking-history"
import type { NewsItem } from "@/types/feed"
import { HoverCard as Popover, HoverCardContent as PopoverContent, HoverCardTrigger as PopoverTrigger } from "@newsnext/ui/components/hover-card"
import { overlayScrollbarsRef } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { cn } from "@newsnext/ui/lib/utils"
import { createEffect, createMemo, createSignal, deep, onSettled, untrack } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"
import { RelativeTime } from "@/hooks/use-relative-time"
import { createCardPresentation } from "@/lib/feed/card-presentation"
import { fetchRankingHistory } from "@/lib/feed/ranking-history"
import { useItemRead } from "@/store/read-items"
import { shortcutSettings as storeShortcutSettings } from "@/store/settings"
import { useLiveCardIdentity } from "./live-card-identity-context"
import { animateNewsItemReturn } from "./news-item-animation"
import { NewsItemAnnotation, SemanticImage } from "./news-item-annotation"
import { NewsItemPreview, NewsItemPreviewDialog } from "./news-item-preview"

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
  const itemRead = useItemRead(() => props.item.url)
  const spacePreviewAvailable = createMemo(() => storeShortcutSettings().toggleNextLayer !== "Space")
  const [pictureIndex, setPictureIndex] = createSignal(0)
  const itemLinkRef = { current: null as HTMLAnchorElement | null }
  const entranceAnimationsRef = { current: [] as Animation[] | null }
  const [popoverOpen, setPopoverOpen] = createSignal(false)
  const [hasOpenedPopover, setHasOpenedPopover] = createSignal(false)
  const [previewDialogOpen, setPreviewDialogOpen] = createSignal(false)
  const [hasOpenedPreviewDialog, setHasOpenedPreviewDialog] = createSignal(false)
  const [activePreviewIndex, setActivePreviewIndex] = createSignal(untrack(() => props.previewIndex ?? 0))
  const activeItem = createMemo(() => props.previewItems?.[activePreviewIndex()] ?? props.item)
  const activeTime = createMemo(() => props.showPreviewTime ?? false ? activeItem().publishedAt : undefined)
  const activeAnnotationSuffix = createMemo(() => activeTime() === undefined
    ? (activePreviewIndex() === (props.previewIndex ?? 0) ? props.annotationSuffix : undefined)
    : <RelativeTime date={activeTime()!} />)
  const canNavigateItems = createMemo(() => props.previewItems !== undefined && props.previewItems.length > 1)
  const [history, setHistory] = createSignal<RankingHistoryData & {
    url: string
  }>()
  const historyUrl = createMemo(() => previewDialogOpen() ? activeItem().url : popoverOpen() ? props.item.url : undefined)
  const historyCardId = createMemo(() => props.rankingHistory?.cardId)
  const historyVersion = createMemo(() => props.rankingHistory?.feedVersion)
  const historyParams = createMemo(() => props.rankingHistory?.params)
  onSettled(() => () => entranceAnimationsRef.current!.forEach(animation => animation.cancel()))
  createEffect(() => {
    const params = historyParams()
    return [historyUrl(), historyCardId(), historyVersion(), params === undefined ? undefined : deep(params)] as const
  }, ([currentHistoryUrl, currentHistoryCardId, currentHistoryVersion, currentHistoryParams]) => {
    if (!currentHistoryUrl || !currentHistoryCardId || currentHistoryVersion === undefined || !currentHistoryParams)
      return
    let cancelled = false
    void fetchRankingHistory({
      cardId: currentHistoryCardId!,
      feedVersion: currentHistoryVersion!,
      params: currentHistoryParams!,
      url: currentHistoryUrl!,
    }).then((result) => {
      if (!cancelled)
        setHistory({ url: currentHistoryUrl!, positions: result, queriedAt: Date.now() })
    }).catch(() => undefined)
    return () => {
      cancelled = true
    }
  })
  const openPreviewDialog = (): void => {
    entranceAnimationsRef.current!.forEach(animation => animation.cancel())
    setActivePreviewIndex(props.previewIndex ?? 0)
    // Same reset as item navigation: never inherit another item's carousel position.
    setPictureIndex(0)
    setPopoverOpen(false)
    setHasOpenedPreviewDialog(true)
    itemLinkRef.current?.focus({ preventScroll: true })
    setPreviewDialogOpen(true)
    itemRead.mark((props.previewItems?.[props.previewIndex ?? 0] ?? props.item).url)
  }
  const navigateToItem = (index: number): void => {
    // Carousel position belongs to the previous item; carryover would show the wrong picture.
    setActivePreviewIndex(index)
    setPictureIndex(0)
    itemRead.mark((props.previewItems?.[index] ?? props.item).url)
  }
  return (
    <>
      <Popover
        overlap
        fitViewport
        overflowPadding={16}
        open={popoverOpen()}
        onOpenChange={(open) => {
          if (open) {
            setHistory(undefined)
            setHasOpenedPopover(true)
          }
          setPopoverOpen(open)
        }}
      >
        <a
          ref={(element) => {
            itemLinkRef.current = element
          }}
          data-news-item
          href={props.item.url}
          // Explicit tabindex includes links in macOS WebView's default Tab order.
          tabindex={0}
          target="_blank"
          rel="noreferrer"
          data-read={itemRead.read() ? "true" : undefined}
          onClick={(event) => {
            if (!event.defaultPrevented && event.button === 0)
              itemRead.mark(props.item.url)
          }}
          onAuxClick={(event) => {
            if (!event.defaultPrevented && event.button === 1)
              itemRead.mark(props.item.url)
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
            if (!event.repeat)
              openPreviewDialog()
          }}
          // Rows stay non-selectable so drag/click gestures win; previews re-enable selection.
          class={cn("relative select-none data-[read=true]:text-neutral-500 dark:data-[read=true]:text-neutral-400 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-theme-400", props.class)}
        >
          {props.children}
          {/* Left-half hover trigger (300ms intent) so the pointer can reach the left-anchored preview without crossing a competing trigger. */}
          <PopoverTrigger as="span" aria-hidden="true" role="presentation" tabindex={-1} class="absolute inset-y-0 left-0 w-1/2" />
        </a>
        {/* Mount previews on first use, then retain them for closing animations. */}
        {hasOpenedPopover() && (
          <PopoverContent ref={overlayScrollbarsRef()} class="max-h-[min(24rem,var(--kb-popper-content-available-height,24rem))] max-w-[min(calc(100dvw-2rem),var(--kb-popper-content-available-width,18rem))] gap-2 overflow-y-auto">
            <NewsItemPreview item={props.item} rankingHistory={history()?.url === props.item.url ? history() : undefined} currentPosition={(props.previewIndex ?? 0) + 1} pictureIndex={pictureIndex()} onPictureIndexChange={setPictureIndex} onOpen={openPreviewDialog} />
          </PopoverContent>
        )}
      </Popover>
      {hasOpenedPreviewDialog() && (
        <NewsItemPreviewDialog
          item={activeItem()}
          rankingHistory={history()?.url === activeItem().url ? history() : undefined}
          currentPosition={activePreviewIndex() + 1}
          open={previewDialogOpen()}
          index={pictureIndex()}
          onIndexChange={setPictureIndex}
          onClose={(origin) => {
            setPreviewDialogOpen(false)
            entranceAnimationsRef.current!.forEach(animation => animation.cancel())
            entranceAnimationsRef.current = []
            const link = activeItem().url === props.item.url
              ? itemLinkRef.current
              : itemLinkRef.current?.closest("[data-live-card-id]")
                  ?.querySelector<HTMLAnchorElement>(`a[data-news-item][href="${CSS.escape(activeItem().url)}"]`)
            const content = link?.querySelector<HTMLElement>("[data-news-item-content]")
            if (content && origin)
              entranceAnimationsRef.current = animateNewsItemReturn(content, origin)
          }}
          annotationSuffix={activeAnnotationSuffix()}
          onPreviousItem={canNavigateItems() && activePreviewIndex() > 0
            ? () => navigateToItem(activePreviewIndex() - 1)
            : undefined}
          onNextItem={canNavigateItems() && activePreviewIndex() < props.previewItems!.length - 1
            ? () => navigateToItem(activePreviewIndex() + 1)
            : undefined}
        />
      )}
    </>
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
