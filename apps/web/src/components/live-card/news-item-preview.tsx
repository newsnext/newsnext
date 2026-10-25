import type { ComponentProps, ReactNode } from "react"
import type { createCardPresentation } from "@/lib/card-presentation"
import type { RankingHistoryData } from "@/lib/ranking-history"
import type { NewsItem } from "@/typings/feed"
import { feedText } from "@newsnext/sdk/models"
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@newsnext/ui/components/dialog"
import { Markdown } from "@newsnext/ui/components/markdown"
import { ProxiedImage } from "@newsnext/ui/components/proxied-image"
import { overlayScrollbarsRef } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { cn } from "@newsnext/ui/lib/utils"
import { useHotkeys } from "@tanstack/react-hotkeys"
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, ExternalLink } from "lucide-react"
import { useRef, useState } from "react"
import { FeedIcon } from "@/components/card-shell/feed-icon"
import { useI18n } from "@/hooks/use-i18n"
import { useLiveCardIdentity } from "./live-card-identity-context"
import { getTitleStartRect } from "./news-item-animation"
import { NewsItemAnnotation } from "./news-item-annotation"
import { RankingHistory } from "./ranking-history"
import { useNewsItemPresentation } from "./use-news-item-presentation"
import { ZoomablePicture } from "./zoomable-picture"

interface NewsItemPreviewProps {
  item: NewsItem
  rankingHistory?: RankingHistoryData
  currentPosition?: number
  pictureIndex: number
  onPictureIndexChange: (index: number) => void
  onOpen: () => void
}

function getPictures(item: Pick<NewsItem, "content">): string[] {
  const pictures = item.content?.pictures
  if (!pictures) return []
  return Array.isArray(pictures) ? pictures : [pictures]
}

function getNextPictureIndex(index: number, offset: number, count: number): number {
  return (Math.min(index, count - 1) + offset + count) % count
}

interface NewsItemPreviewIdentityProps extends Pick<ComponentProps<typeof FeedIcon>, "onImageStatusChange"> {
  centered: boolean
  presentation: ReturnType<typeof createCardPresentation>["header"]
}

function NewsItemPreviewIdentity({ centered, presentation, onImageStatusChange }: NewsItemPreviewIdentityProps): ReactNode {
  const identity = useLiveCardIdentity()

  return (
    <div className={cn("flex w-full items-center gap-2.5", centered && "mx-auto max-w-3xl")}>
      <FeedIcon
        color={identity.color}
        badge={presentation.badge}
        icon={presentation.icon}
        size="default"
        title={presentation.name}
        onImageStatusChange={onImageStatusChange}
      />
      <span className="min-w-0 truncate text-base font-medium">
        {presentation.name}
      </span>
    </div>
  )
}

export function NewsItemPreview({
  item,
  rankingHistory,
  currentPosition,
  pictureIndex,
  onPictureIndexChange,
  onOpen,
}: NewsItemPreviewProps): ReactNode {
  const { t } = useI18n()
  const { content } = item
  const pictures = getPictures(item)
  const hasOpenTarget = pictures.length > 0 || Boolean(content?.markdown || content?.text)

  return (
    <div
      className="flex cursor-zoom-in flex-col gap-2 select-none [text-autospace:normal]"
      onClick={(event) => {
        event.preventDefault()
        onOpen()
      }}
    >
      {pictures.length > 0 && (
        <NewsItemPictureCarousel
          pictures={pictures}
          title={feedText(item.title)}
          index={pictureIndex}
          onIndexChange={onPictureIndexChange}
          onPictureOpen={onOpen}
        />
      )}
      {content?.markdown
        ? (
            <div
              role="button"
              tabIndex={0}
              aria-label={t("newsItemPreviewTitle")}
              className="cursor-zoom-in rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-theme-400"
              onKeyDown={(event) => {
                if ((event.key !== "Enter" && event.key !== " ") || event.nativeEvent.isComposing || event.keyCode === 229
                  || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
                  return
                }
                event.preventDefault()
                event.stopPropagation()
                if (event.repeat) return
                onOpen()
              }}
            >
              <div inert>
                <Markdown markdown={content.markdown} />
              </div>
            </div>
          )
        : content?.text && (
          <button
            type="button"
            className="cursor-zoom-in whitespace-pre-wrap wrap-break-word rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-theme-400"
          >
            {content.text}
          </button>
        )}
      {!hasOpenTarget && (
        <button
          type="button"
          className="cursor-zoom-in wrap-break-word rounded-lg text-left text-base font-medium outline-none focus-visible:ring-2 focus-visible:ring-theme-400"
        >
          {feedText(item.title)}
        </button>
      )}
      {currentPosition !== undefined && <RankingHistory history={rankingHistory} currentPosition={currentPosition} />}
    </div>
  )
}

interface NewsItemPictureCarouselProps {
  pictures: string[]
  title: string
  expanded?: boolean
  index: number
  onIndexChange: (index: number) => void
  onPictureOpen?: () => void
}

function NewsItemPictureCarousel({
  pictures,
  title,
  expanded = false,
  index: requestedIndex,
  onIndexChange,
  onPictureOpen,
}: NewsItemPictureCarouselProps): ReactNode {
  const { t } = useI18n()
  const index = Math.min(requestedIndex, pictures.length - 1)
  const hasMultiplePictures = pictures.length > 1
  const picture = pictures[index]
  if (!picture) return null

  const changePicture = (offset: number): void => {
    onIndexChange(getNextPictureIndex(index, offset, pictures.length))
  }

  const previous = (): void => changePicture(-1)
  const next = (): void => changePicture(1)

  return (
    <div
      className={cn(
        "relative flex items-center justify-center overflow-hidden",
        expanded
          ? "size-full"
          : "aspect-video w-full bg-black/5 dark:bg-white/5",
      )}
      onKeyDown={(event) => {
        if (expanded || !hasMultiplePictures) return
        if (event.key === "ArrowLeft") {
          event.preventDefault()
          previous()
        } else if (event.key === "ArrowRight") {
          event.preventDefault()
          next()
        }
      }}
    >
      {onPictureOpen
        ? (
            <button
              type="button"
              className="size-full cursor-zoom-in outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-theme-400"
              aria-label={t("viewImage")}
              onClick={(event) => {
                event.stopPropagation()
                onPictureOpen()
              }}
            >
              <ProxiedImage
                src={picture}
                alt={title}
                loading="eager"
                className="size-full object-contain"
              />
            </button>
          )
        : <ZoomablePicture key={`${index}:${picture}`} src={picture} title={title} />}
      {hasMultiplePictures && (
        <>
          <PictureNavigationButton direction="previous" label={t("previousImage")} onClick={previous} />
          <PictureNavigationButton direction="next" label={t("nextImage")} onClick={next} />
          <span className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/60 px-2 py-0.5 text-xs tabular-nums text-white">
            {index + 1}
            /
            {pictures.length}
          </span>
        </>
      )}
    </div>
  )
}

function PictureNavigationButton({
  direction,
  label,
  onClick,
}: {
  direction: "next" | "previous"
  label: string
  onClick: () => void
}): ReactNode {
  const Icon = direction === "previous" ? ChevronLeft : ChevronRight
  return (
    <button
      type="button"
      aria-label={label}
      aria-keyshortcuts={direction === "previous" ? "ArrowLeft" : "ArrowRight"}
      title={`${label} (${direction === "previous" ? "←" : "→"})`}
      onClick={(event) => {
        event.stopPropagation()
        onClick()
      }}
      className={cn(
        "absolute top-1/2 z-10 flex size-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white opacity-80 outline-none transition-opacity hover:opacity-100 focus-visible:ring-2 focus-visible:ring-white",
        direction === "previous" ? "left-2" : "right-2",
      )}
    >
      <Icon className="size-5" />
    </button>
  )
}

interface NewsItemPreviewDialogProps {
  item: NewsItem
  rankingHistory?: RankingHistoryData
  currentPosition?: number
  open: boolean
  index: number
  onIndexChange: (index: number) => void
  onClose: (origin: DOMRect | undefined) => void
  annotationSuffix?: ReactNode
  markScale?: number
  onPreviousItem?: () => void
  onNextItem?: () => void
}

export function NewsItemPreviewDialog({
  item,
  rankingHistory,
  currentPosition,
  open,
  index,
  onIndexChange,
  onClose,
  annotationSuffix,
  markScale,
  onPreviousItem,
  onNextItem,
}: NewsItemPreviewDialogProps): ReactNode {
  const { t } = useI18n()
  const identity = useLiveCardIdentity()
  const presentation = useNewsItemPresentation(item, identity, "detail")
  const previewTitleRef = useRef<HTMLHeadingElement>(null)
  const originalLinkRef = useRef<HTMLAnchorElement>(null)
  const [dialogElement, setDialogElement] = useState<HTMLDivElement | null>(null)
  const pictures = getPictures(presentation)
  const { content } = presentation

  const hasMedia = pictures.length > 0
  const hasBody = Boolean(content?.markdown || content?.text)

  const changePicture = (offset: number): void => {
    onIndexChange(getNextPictureIndex(index, offset, pictures.length))
  }

  useHotkeys(
    [
      {
        hotkey: "ArrowUp",
        callback: () => onPreviousItem?.(),
        options: { meta: { name: t("previousItem") } },
      },
      {
        hotkey: "ArrowDown",
        callback: () => onNextItem?.(),
        options: { meta: { name: t("nextItem") } },
      },
      {
        hotkey: "ArrowLeft",
        callback: () => changePicture(-1),
        options: { enabled: open && pictures.length > 1, meta: { name: t("previousImage") } },
      },
      {
        hotkey: "ArrowRight",
        callback: () => changePicture(1),
        options: { enabled: open && pictures.length > 1, meta: { name: t("nextImage") } },
      },
      {
        hotkey: "O",
        callback: () => originalLinkRef.current?.click(),
        options: { requireReset: true, meta: { name: t("openOriginal") } },
      },
    ],
    {
      target: { current: dialogElement },
      enabled: open,
    },
  )

  return (
    <Dialog
      open={open}
      onOpenChange={(open) => {
        if (!open) onClose(previewTitleRef.current ? getTitleStartRect(previewTitleRef.current) : undefined)
      }}
    >
      <DialogContent
        ref={setDialogElement}
        variant="bare"
        className="h-[calc(100dvh-3rem)] w-[calc(100%-3rem)] [text-autospace:normal] sm:max-w-6xl lg:w-[calc(100%-11rem)]"
        surfaceClassName="overflow-hidden bg-background shadow-2xl"
      >
        <div
          className={cn(
            "grid size-full min-h-0",
            hasMedia && "grid-rows-[42dvh_minmax(0,1fr)] lg:grid-cols-[minmax(0,3fr)_minmax(22rem,2fr)] lg:grid-rows-1",
          )}
        >
          {hasMedia && (
            <div className="min-h-0 bg-neutral-200/50 lg:h-full dark:bg-neutral-800/25">
              <NewsItemPictureCarousel
                key={item.url}
                expanded
                pictures={pictures}
                title={feedText(item.title)}
                index={index}
                onIndexChange={onIndexChange}
              />
            </div>
          )}
          <section className={cn(
            "flex min-h-0 flex-col select-text",
            hasMedia && "border-t border-border/60 lg:border-t-0 lg:border-l",
          )}
          >
            <header className="flex h-18 shrink-0 items-center px-6">
              <NewsItemPreviewIdentity centered={!hasMedia} presentation={presentation.header} onImageStatusChange={presentation.onHeaderImageStatusChange} />
            </header>
            <article ref={overlayScrollbarsRef} className="min-h-0 flex-1 overflow-y-auto px-6 pb-10">
              <div className={cn(!hasMedia && "mx-auto w-full max-w-3xl")}>
                <DialogTitle ref={previewTitleRef} className="text-lg text-justify">
                  {presentation.title}
                </DialogTitle>
                {currentPosition !== undefined && <RankingHistory history={rankingHistory} currentPosition={currentPosition} />}
                {hasBody && (
                  <div className="mt-4 text-justify text-[16px] text-foreground/90">
                    {content?.markdown
                      ? <Markdown markdown={content.markdown} />
                      : <p className="whitespace-pre-wrap wrap-break-word">{content?.text}</p>}
                  </div>
                )}
              </div>
            </article>
            <footer className="flex min-h-16 shrink-0 items-center justify-between gap-4 border-t border-border/60 py-4 pr-4 pl-6">
              <NewsItemAnnotation
                mark={presentation.mark}
                stats={presentation.stats}
                annotation={presentation.annotation}
                icon={presentation.icon}
                onImageStatusChange={presentation.onImageStatusChange}
                annotationSuffix={annotationSuffix}
                markScale={markScale}
                truncate={false}
                size="large"
                className="min-w-0 flex-1 flex-wrap gap-2 text-foreground"
              />
              <div className="ml-auto flex shrink-0 items-center gap-1">
                {(onPreviousItem || onNextItem) && (
                  <>
                    <ItemNavigationButton
                      direction="previous"
                      label={t("previousItem")}
                      onClick={onPreviousItem}
                    />
                    <ItemNavigationButton
                      direction="next"
                      label={t("nextItem")}
                      onClick={onNextItem}
                    />
                  </>
                )}
                <a
                  ref={originalLinkRef}
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={t("openOriginal")}
                  aria-keyshortcuts="o"
                  title={`${t("openOriginal")} (o)`}
                  className="flex size-9 shrink-0 items-center justify-center rounded-full outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-theme-400"
                >
                  <ExternalLink className="size-5" />
                </a>
              </div>
            </footer>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function ItemNavigationButton({ direction, label, onClick }: {
  direction: "next" | "previous"
  label: string
  onClick?: () => void
}): ReactNode {
  const Icon = direction === "previous" ? ChevronUp : ChevronDown
  return (
    <button
      type="button"
      aria-label={label}
      aria-keyshortcuts={direction === "previous" ? "ArrowUp" : "ArrowDown"}
      title={`${label} (${direction === "previous" ? "↑" : "↓"})`}
      disabled={!onClick}
      onClick={onClick}
      className="flex size-9 shrink-0 items-center justify-center rounded-full outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-theme-400 disabled:pointer-events-none disabled:opacity-30"
    >
      <Icon className="size-5" />
    </button>
  )
}
