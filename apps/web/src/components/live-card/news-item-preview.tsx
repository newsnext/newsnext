import type { ComponentProps, JSX } from "@solidjs/web"
import type { createCardPresentation } from "@/lib/card-presentation"
import type { RankingHistoryData } from "@/lib/ranking-history"
import type { NewsItem } from "@/typings/feed"
import { feedText } from "@newsnext/sdk/models"
import { Dialog, DialogContent, DialogTitle } from "@newsnext/ui/components/dialog"
import { LucideChevronDown as ChevronDown, LucideChevronLeft as ChevronLeft, LucideChevronRight as ChevronRight, LucideChevronUp as ChevronUp, LucideExternalLink as ExternalLink } from "@newsnext/ui/components/icons"
import { Markdown } from "@newsnext/ui/components/markdown"
import { ProxiedImage } from "@newsnext/ui/components/proxied-image"
import { overlayScrollbarsRef } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { cn } from "@newsnext/ui/lib/utils"
import { dynamic } from "@solidjs/web"
import { createMemo, createSignal, For, Show } from "solid-js"
import { FeedIcon } from "@/components/card-shell/feed-icon"
import { useHotkeys } from "@/hooks/use-hotkeys"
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
  if (!pictures)
    return []
  return Array.isArray(pictures) ? pictures : [pictures]
}
function getNextPictureIndex(index: number, offset: number, count: number): number {
  return (Math.min(index, count - 1) + offset + count) % count
}
interface NewsItemPreviewIdentityProps extends Pick<ComponentProps<typeof FeedIcon>, "onImageStatusChange"> {
  centered: boolean
  presentation: ReturnType<typeof createCardPresentation>["header"]
}
function NewsItemPreviewIdentity(props: NewsItemPreviewIdentityProps): JSX.Element {
  const identity = useLiveCardIdentity()
  return (
    <div class={cn("flex w-full items-center gap-2.5", props.centered && "mx-auto max-w-3xl")}>
      <FeedIcon color={identity.color} badge={props.presentation.badge} icon={props.presentation.icon} size="default" title={props.presentation.name} onImageStatusChange={props.onImageStatusChange} />
      <span class="min-w-0 truncate text-base font-medium">
        {props.presentation.name}
      </span>
    </div>
  )
}
export function NewsItemPreview(props: NewsItemPreviewProps): JSX.Element {
  const i18n = useI18n()
  const item = createMemo(() => props.item)
  const pictures = createMemo(() => getPictures(props.item))
  const hasOpenTarget = createMemo(() => pictures().length > 0 || Boolean(item().content?.markdown || item().content?.text))
  return (
    <div
      class="flex cursor-zoom-in flex-col gap-2 select-none [text-autospace:normal]"
      onClick={(event) => {
        event.preventDefault()
        props.onOpen()
      }}
    >
      {pictures().length > 0 && (<NewsItemPictureCarousel pictures={pictures()} title={feedText(props.item.title)} index={props.pictureIndex} onIndexChange={props.onPictureIndexChange} onPictureOpen={props.onOpen} />)}
      {item().content?.markdown
        ? (
            <div
              role="button"
              tabindex={0}
              aria-label={i18n.t("newsItemPreviewTitle")}
              class="cursor-zoom-in rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-theme-400"
              onKeyDown={(event) => {
                if ((event.key !== "Enter" && event.key !== " ") || event.isComposing || event.keyCode === 229
                  || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
                  return
                }
                event.preventDefault()
                event.stopPropagation()
                if (event.repeat)
                  return
                props.onOpen()
              }}
            >
              <div inert>
                <Markdown markdown={item().content!.markdown!} />
              </div>
            </div>
          )
        : item().content?.text && (
          <button type="button" class="cursor-zoom-in whitespace-pre-wrap wrap-break-word rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-theme-400">
            {item().content!.text}
          </button>
        )}
      {!hasOpenTarget() && (
        <button type="button" class="cursor-zoom-in wrap-break-word rounded-lg text-left text-base font-medium outline-none focus-visible:ring-2 focus-visible:ring-theme-400">
          {feedText(props.item.title)}
        </button>
      )}
      {props.currentPosition !== undefined && <RankingHistory history={props.rankingHistory} currentPosition={props.currentPosition} />}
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
function NewsItemPictureCarousel(props: NewsItemPictureCarouselProps): JSX.Element {
  const i18n = useI18n()
  const index = createMemo(() => Math.min(props.index, props.pictures.length - 1))
  const hasMultiplePictures = createMemo(() => props.pictures.length > 1)
  const picture = createMemo(() => props.pictures[index()])
  const changePicture = (offset: number): void => {
    props.onIndexChange(getNextPictureIndex(index(), offset, props.pictures.length))
  }
  const previous = (): void => changePicture(-1)
  const next = (): void => changePicture(1)
  return (
    <Show when={picture()}>
      <div
        class={cn("relative flex items-center justify-center overflow-hidden", props.expanded ?? false
          ? "size-full"
          : "aspect-video w-full bg-black/5 dark:bg-white/5")}
        onKeyDown={(event) => {
          if ((props.expanded ?? false) || !hasMultiplePictures())
            return
          if (event.key === "ArrowLeft") {
            event.preventDefault()
            previous()
          } else if (event.key === "ArrowRight") {
            event.preventDefault()
            next()
          }
        }}
      >
        {props.onPictureOpen
          ? (
              <button
                type="button"
                class="size-full cursor-zoom-in outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-theme-400"
                aria-label={i18n.t("viewImage")}
                onClick={(event) => {
                  event.stopPropagation()
                  props.onPictureOpen!()
                }}
              >
                <ProxiedImage src={picture()!} alt={props.title} loading="eager" class="size-full object-contain" />
              </button>
            )
          : <For each={[`${props.index}:${picture()}`]}>{() => <ZoomablePicture src={picture()!} title={props.title} />}</For>}
        {hasMultiplePictures() && (
          <>
            <PictureNavigationButton direction="previous" label={i18n.t("previousImage")} onClick={previous} />
            <PictureNavigationButton direction="next" label={i18n.t("nextImage")} onClick={next} />
            <span class="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/60 px-2 py-0.5 text-xs tabular-nums text-white">
              {index() + 1}
              /
              {props.pictures.length}
            </span>
          </>
        )}
      </div>
    </Show>
  )
}
function PictureNavigationButton(props: {
  direction: "next" | "previous"
  label: string
  onClick: () => void
}): JSX.Element {
  const Icon = dynamic(() => props.direction === "previous" ? ChevronLeft : ChevronRight)
  return (
    <button
      type="button"
      aria-label={props.label}
      aria-keyshortcuts={props.direction === "previous" ? "ArrowLeft" : "ArrowRight"}
      title={`${props.label} (${props.direction === "previous" ? "←" : "→"})`}
      onClick={(event) => {
        event.stopPropagation()
        props.onClick()
      }}
      class={cn("absolute top-1/2 z-10 flex size-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white opacity-80 outline-none transition-opacity hover:opacity-100 focus-visible:ring-2 focus-visible:ring-white", props.direction === "previous" ? "left-2" : "right-2")}
    >
      <Icon class="size-5" />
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
  annotationSuffix?: JSX.Element
  markScale?: number
  onPreviousItem?: () => void
  onNextItem?: () => void
}
export function NewsItemPreviewDialog(props: NewsItemPreviewDialogProps): JSX.Element {
  const i18n = useI18n()
  const identity = useLiveCardIdentity()
  const presentation = useNewsItemPresentation(() => props.item, () => identity, "detail")
  const previewTitleRef = { current: null as HTMLHeadingElement | null }
  const originalLinkRef = { current: null as HTMLAnchorElement | null }
  const [dialogElement, setDialogElement] = createSignal<HTMLDivElement | null>(null)
  const pictures = createMemo(() => getPictures(presentation))
  const hasMedia = createMemo(() => pictures().length > 0)
  const hasBody = createMemo(() => Boolean(presentation.content?.markdown || presentation.content?.text))
  const changePicture = (offset: number): void => {
    props.onIndexChange(getNextPictureIndex(props.index, offset, pictures().length))
  }
  useHotkeys(() => [
    {
      hotkey: "ArrowUp",
      callback: () => props.onPreviousItem?.(),
      options: { meta: { name: i18n.t("previousItem") } },
    },
    {
      hotkey: "ArrowDown",
      callback: () => props.onNextItem?.(),
      options: { meta: { name: i18n.t("nextItem") } },
    },
    {
      hotkey: "ArrowLeft",
      callback: () => changePicture(-1),
      options: { enabled: props.open && pictures().length > 1, meta: { name: i18n.t("previousImage") } },
    },
    {
      hotkey: "ArrowRight",
      callback: () => changePicture(1),
      options: { enabled: props.open && pictures().length > 1, meta: { name: i18n.t("nextImage") } },
    },
    {
      hotkey: "O",
      callback: () => originalLinkRef.current?.click(),
      options: { requireReset: true, meta: { name: i18n.t("openOriginal") } },
    },
  ], {
    get target() {
      return dialogElement()
    },
    get enabled() {
      return props.open
    },
  })
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open)
          props.onClose(previewTitleRef.current ? getTitleStartRect(previewTitleRef.current) : undefined)
      }}
    >
      <DialogContent ref={setDialogElement} variant="bare" class="h-[calc(100dvh-3rem)] w-[calc(100%-3rem)] [text-autospace:normal] sm:max-w-6xl lg:w-[calc(100%-11rem)]" surfaceClassName="overflow-hidden bg-background shadow-2xl">
        <div class={cn("grid size-full min-h-0", hasMedia() && "grid-rows-[42dvh_minmax(0,1fr)] lg:grid-cols-[minmax(0,3fr)_minmax(22rem,2fr)] lg:grid-rows-1")}>
          {hasMedia() && (
            <div class="min-h-0 bg-neutral-200/50 lg:h-full dark:bg-neutral-800/25">
              <For each={[props.item.url]}>{() => <NewsItemPictureCarousel expanded pictures={pictures()} title={feedText(props.item.title)} index={props.index} onIndexChange={props.onIndexChange} />}</For>
            </div>
          )}
          <section class={cn("flex min-h-0 flex-col select-text", hasMedia() && "border-t border-border/60 lg:border-t-0 lg:border-l")}>
            <header class="flex h-18 shrink-0 items-center px-6">
              <NewsItemPreviewIdentity centered={!hasMedia()} presentation={presentation.header} onImageStatusChange={presentation.onHeaderImageStatusChange} />
            </header>
            <article ref={overlayScrollbarsRef()} class="min-h-0 flex-1 overflow-y-auto px-6 pb-10">
              <div class={cn(!hasMedia() && "mx-auto w-full max-w-3xl")}>
                <DialogTitle
                  ref={(element) => {
                    previewTitleRef.current = element
                  }}
                  class="text-lg text-justify"
                >
                  {presentation.title}
                </DialogTitle>
                {props.currentPosition !== undefined && <RankingHistory history={props.rankingHistory} currentPosition={props.currentPosition} />}
                {hasBody() && (
                  <div class="mt-4 text-justify text-[16px] text-foreground/90">
                    {presentation.content?.markdown
                      ? <Markdown markdown={presentation.content!.markdown!} />
                      : <p class="whitespace-pre-wrap wrap-break-word">{presentation.content?.text}</p>}
                  </div>
                )}
              </div>
            </article>
            <footer class="flex min-h-16 shrink-0 items-center justify-between gap-4 border-t border-border/60 py-4 pr-4 pl-6">
              <NewsItemAnnotation mark={presentation.mark} stats={presentation.stats} annotation={presentation.annotation} icon={presentation.icon} onImageStatusChange={presentation.onImageStatusChange} annotationSuffix={props.annotationSuffix} markScale={props.markScale} truncate={false} size="large" class="min-w-0 flex-1 flex-wrap gap-2 text-foreground" />
              <div class="ml-auto flex shrink-0 items-center gap-1">
                {(props.onPreviousItem || props.onNextItem) && (
                  <>
                    <ItemNavigationButton direction="previous" label={i18n.t("previousItem")} onClick={props.onPreviousItem} />
                    <ItemNavigationButton direction="next" label={i18n.t("nextItem")} onClick={props.onNextItem} />
                  </>
                )}
                <a
                  ref={(element) => {
                    originalLinkRef.current = element
                  }}
                  href={props.item.url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={i18n.t("openOriginal")}
                  aria-keyshortcuts="o"
                  title={`${i18n.t("openOriginal")} (o)`}
                  class="flex size-9 shrink-0 items-center justify-center rounded-full outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-theme-400"
                >
                  <ExternalLink class="size-5" />
                </a>
              </div>
            </footer>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  )
}
function ItemNavigationButton(props: {
  direction: "next" | "previous"
  label: string
  onClick?: () => void
}): JSX.Element {
  const Icon = dynamic(() => props.direction === "previous" ? ChevronUp : ChevronDown)
  return (
    <button type="button" aria-label={props.label} aria-keyshortcuts={props.direction === "previous" ? "ArrowUp" : "ArrowDown"} title={`${props.label} (${props.direction === "previous" ? "↑" : "↓"})`} disabled={!props.onClick} onClick={() => props.onClick?.()} class="flex size-9 shrink-0 items-center justify-center rounded-full outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-theme-400 disabled:pointer-events-none disabled:opacity-30">
      <Icon class="size-5" />
    </button>
  )
}
