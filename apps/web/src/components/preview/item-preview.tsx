import type { MarkdownProps } from "@newsnext/ui/components/markdown"
import type { JSX } from "@solidjs/web"
import type { RankingHistoryData } from "@/lib/feed/ranking-history"
import type { NewsItem } from "@/types/feed"
import { feedText } from "@newsnext/sdk/models"
import { Dialog, DialogContent, DialogTitle } from "@newsnext/ui/components/dialog"
import { LucideChevronDown as ChevronDown, LucideChevronLeft as ChevronLeft, LucideChevronRight as ChevronRight, LucideChevronUp as ChevronUp, LucideExternalLink as ExternalLink } from "@newsnext/ui/components/icons"
import { ProxiedImage } from "@newsnext/ui/components/proxied-image"
import { overlayScrollbarsRef } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { cn } from "@newsnext/ui/lib/utils"
import { dynamic } from "@solidjs/web"
import { createMemo, createSignal, For, lazy, Loading, Show } from "solid-js"
import { FeedIcon } from "@/components/card-shell/feed-icon"
import { useCardIdentity } from "@/components/card-shell/card-identity"
import { NewsItemAnnotation } from "@/components/live-card/news-item-annotation"
import { ZoomablePicture } from "@/components/live-card/zoomable-picture"
import { useHotkeys } from "@/hooks/use-hotkeys"
import { useI18n } from "@/hooks/use-i18n"
import { createCardPresentation } from "@/lib/feed/card-presentation"

const RankingChart = lazy(() => import("@/components/live-card/ranking-history").catch(() => ({ RankingHistory: () => null })), { export: "RankingHistory" })
function RankingHistory(props: Pick<PreviewContentProps, "position" | "rankingHistory">) {
  return (
    <Loading fallback={null}>
      {props.rankingHistory && props.position !== undefined && <RankingChart history={props.rankingHistory} currentPosition={props.position} />}
    </Loading>
  )
}

function PlainMarkdown(props: MarkdownProps) {
  return <p class="whitespace-pre-wrap wrap-anywhere">{props.markdown}</p>
}
export function createMarkdownPreview(load: () => Promise<typeof import("@newsnext/ui/components/markdown")>) {
  let renderer = createRenderer()
  function createRenderer() {
    return lazy(() => load().catch(() => {
      // Solid caches the fallback as a successful load. Retry on the next mount.
      renderer = createRenderer()
      return { Markdown: PlainMarkdown }
    }), { export: "Markdown" })
  }
  return function MarkdownPreview(props: MarkdownProps) {
    const Renderer = renderer
    return (
      <Loading fallback={<PlainMarkdown markdown={props.markdown} />}>
        <Renderer {...props} />
      </Loading>
    )
  }
}
export const MarkdownPreview = createMarkdownPreview(() => import("@newsnext/ui/components/markdown"))

interface PreviewContentProps {
  item: NewsItem
  position?: number
  rankingHistory?: RankingHistoryData
}
interface ItemPreviewProps extends PreviewContentProps {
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
interface ItemPreviewIdentityProps {
  centered: boolean
  presentation: ReturnType<typeof createCardPresentation>["header"]
}
function ItemPreviewIdentity(props: ItemPreviewIdentityProps): JSX.Element {
  const identity = useCardIdentity()
  return (
    <div class={cn("flex min-w-0 w-full items-center gap-2", props.centered && "mx-auto max-w-3xl")}>
      <FeedIcon color={identity.color} badge={props.presentation.badge} icon={props.presentation.icon} avatarSeed={props.presentation.avatarSeed} appOwnedIcon={props.presentation.appOwnedIcon} size="default" title={props.presentation.name} />
      <span class="min-w-0 truncate text-base font-medium">
        {props.presentation.name}
      </span>
    </div>
  )
}
export function ItemPreview(props: ItemPreviewProps): JSX.Element {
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
      {pictures().length > 0 && (<ItemPictureCarousel pictures={pictures()} title={feedText(props.item.title)} index={props.pictureIndex} onIndexChange={props.onPictureIndexChange} onPictureOpen={props.onOpen} />)}
      {item().content?.markdown
        ? (
            <div
              role="button"
              tabindex={0}
              aria-label={i18n.t("newsItemPreviewTitle")}
              class="cursor-zoom-in curve-row text-left outline-none focus-visible:ring-2 focus-visible:ring-theme-400"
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
                <MarkdownPreview markdown={item().content!.markdown!} />
              </div>
            </div>
          )
        : item().content?.text && (
          <button type="button" class="cursor-zoom-in whitespace-pre-wrap wrap-break-word curve-row text-left outline-none focus-visible:ring-2 focus-visible:ring-theme-400">
            {item().content!.text}
          </button>
        )}
      {!hasOpenTarget() && (
        <button type="button" class="cursor-zoom-in wrap-break-word curve-row text-left text-base font-medium outline-none focus-visible:ring-2 focus-visible:ring-theme-400">
          {feedText(props.item.title)}
        </button>
      )}
      <RankingHistory position={props.position} rankingHistory={props.rankingHistory} />
    </div>
  )
}
interface ItemPictureCarouselProps {
  pictures: string[]
  title: string
  expanded?: boolean
  index: number
  onIndexChange: (index: number) => void
  onPictureOpen?: () => void
}
function ItemPictureCarousel(props: ItemPictureCarouselProps): JSX.Element {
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
            <span class="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/60 px-2 py-1 text-xs tabular-nums text-white">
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
interface ItemPreviewDialogProps extends PreviewContentProps {
  open: boolean
  index: number
  onIndexChange: (index: number) => void
  onClose: () => void
  annotationSuffix?: JSX.Element
  onPreviousItem?: () => void
  onNextItem?: () => void
}
export function ItemPreviewDialog(props: ItemPreviewDialogProps): JSX.Element {
  const i18n = useI18n()
  const identity = useCardIdentity()
  const presentation = createMemo(() => createCardPresentation({ item: props.item, card: identity, view: "detail" }))
  const originalLinkRef = { current: null as HTMLAnchorElement | null }
  const [dialogElement, setDialogElement] = createSignal<HTMLDivElement | null>(null)
  const pictures = createMemo(() => getPictures(presentation()))
  const hasMedia = createMemo(() => pictures().length > 0)
  const hasBody = createMemo(() => Boolean(presentation().content?.markdown || presentation().content?.text))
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
        if (!open) props.onClose()
      }}
    >
      <DialogContent ref={setDialogElement} variant="flush" class={`h-[calc(100dvh-2rem)] w-[calc(100dvw-2rem)] [text-autospace:normal] sm:h-[calc(100dvh-3rem)] sm:w-[calc(100dvw-3rem)] sm:max-w-6xl lg:w-[calc(100dvw-11rem)] ${identity.color}`} surfaceClassName="min-h-0 min-w-0">
        <div class={cn("grid size-full min-h-0 min-w-0 grid-cols-1", hasMedia() && "grid-rows-[42dvh_minmax(0,1fr)] lg:grid-cols-[minmax(0,3fr)_minmax(22rem,2fr)] lg:grid-rows-1")}>
          {hasMedia() && (
            <div class="min-h-0 min-w-0 bg-neutral-200/50 lg:h-full dark:bg-neutral-800/25">
              <For each={[props.item.url]}>{() => <ItemPictureCarousel expanded pictures={pictures()} title={feedText(props.item.title)} index={props.index} onIndexChange={props.onIndexChange} />}</For>
            </div>
          )}
          <section class={cn("flex min-h-0 min-w-0 flex-col select-text", hasMedia() && "border-t border-border/60 lg:border-t-0 lg:border-l")}>
            <header class="flex h-16 shrink-0 items-center px-(--inset-reading) sm:h-18 sm:px-(--inset-page)">
              <ItemPreviewIdentity centered={!hasMedia()} presentation={presentation().header} />
            </header>
            <article ref={overlayScrollbarsRef()} class="min-h-0 min-w-0 flex-1 overflow-y-auto px-(--inset-reading) pb-(--inset-reading) sm:px-(--inset-page) sm:pb-(--inset-page)">
              <div class={cn("min-w-0", !hasMedia() && "mx-auto w-full max-w-3xl")}>
                <DialogTitle class="wrap-anywhere text-lg leading-snug text-justify">
                  {presentation().title}
                </DialogTitle>
                <RankingHistory position={props.position} rankingHistory={props.rankingHistory} />
                {hasBody() && (
                  <div class="mt-4 min-w-0 text-justify text-base text-foreground/90">
                    {presentation().content?.markdown
                      ? <MarkdownPreview markdown={presentation().content!.markdown!} class="min-w-0 wrap-anywhere" />
                      : <p class="whitespace-pre-wrap wrap-anywhere">{presentation().content?.text}</p>}
                  </div>
                )}
              </div>
            </article>
            <footer class="flex min-h-14 shrink-0 items-center justify-between gap-2 border-t border-border/60 px-(--inset-reading) py-3 sm:min-h-16 sm:gap-4 sm:px-(--inset-page) sm:py-4">
              <NewsItemAnnotation mark={presentation().mark} stats={presentation().stats} annotation={presentation().annotation} icon={presentation().icon} annotationSuffix={props.annotationSuffix} truncate={false} size="large" class="min-w-0 flex-1 flex-wrap gap-2 wrap-anywhere text-foreground" />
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
