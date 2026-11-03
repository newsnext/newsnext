import type { JSX } from "@solidjs/web"
import type { ResolvedRadarSuggestion } from "@/lib/radar"
import { RSS_FEED_ID } from "@newsnext/application/radar/rss"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@newsnext/ui/components/dialog"
import { useOverlayScrollbars } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { animateElement } from "@newsnext/ui/lib/animate"
import { useNavigate } from "@tanstack/solid-router"
import { createEffect, createMemo, createSignal } from "solid-js"
import { ScrollProgressProvider } from "@/components/common/scroll-progress-provider"
import { RadarDeck } from "@/components/radar/radar-deck"
import { useI18n } from "@/hooks/use-i18n"
import { actions } from "@/lib/actions"
import { consumeExternalRssRadarOpenRequest } from "@/lib/radar"

async function animateCardToBoard(cardId: string, feedElement: HTMLElement | null): Promise<void> {
  if (!feedElement)
    return
  const feedRect = feedElement.getBoundingClientRect()
  const clone = feedElement.cloneNode(true) as HTMLElement
  Object.assign(clone.style, {
    position: "fixed",
    left: `${feedRect.left}px`,
    top: `${feedRect.top}px`,
    width: `${feedRect.width}px`,
    height: `${feedRect.height}px`,
    margin: "0",
    opacity: "1",
    pointerEvents: "none",
    transform: "none",
    transformOrigin: "top left",
    zIndex: "100",
  })
  document.body.append(clone)
  try {
    const selector = `[data-live-card-id="${CSS.escape(cardId)}"]`
    const deadline = performance.now() + 1500
    let target: HTMLElement | null = null
    while (!target && performance.now() < deadline) {
      target = document.querySelector<HTMLElement>(selector)
      if (!target)
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    }
    if (!target)
      return
    target.scrollIntoView({ block: "center", behavior: "instant" })
    const targetRect = target.getBoundingClientRect()
    const previousVisibility = target.style.visibility
    target.style.visibility = "hidden"
    try {
      await animateElement(clone, [
        { transform: "translate(0px, 0px) scale(1, 1)" },
        {
          transform: `translate(${targetRect.left - feedRect.left}px, ${targetRect.top - feedRect.top}px) scale(${targetRect.width / feedRect.width}, ${targetRect.height / feedRect.height})`,
        },
      ], { duration: 750, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }).finished
    } finally {
      target.style.visibility = previousVisibility
    }
  } finally {
    clone.remove()
  }
}
type ExternalRssRadarState = {
  feedUrl: string
  status: "loading"
} | {
  message: string
  status: "error"
} | {
  status: "ready"
  suggestion: ResolvedRadarSuggestion
}
function readInitialState(): ExternalRssRadarState | null {
  const intent = consumeExternalRssRadarOpenRequest()
  if (!intent)
    return null
  return "feedUrl" in intent
    ? { status: "loading", feedUrl: intent.feedUrl }
    : { status: "error", message: intent.message }
}
export function ExternalRssRadarDialog(): JSX.Element | null {
  const i18n = useI18n()
  const navigate = useNavigate()
  const [state, setState] = createSignal<ExternalRssRadarState | null>(readInitialState)
  const [isCelebrating, setIsCelebrating] = createSignal(false)
  const scrollContainerRef = { current: null as HTMLDivElement | null }
  const [scrollContainer, setScrollContainer] = createSignal<HTMLDivElement | null>(null)
  const loadingFeedUrl = createMemo(() => {
    const current = state()
    return current?.status === "loading" ? current.feedUrl : null
  })
  const errorState = createMemo(() => {
    const current = state()
    return current?.status === "error" ? current : undefined
  })
  const readyState = createMemo(() => {
    const current = state()
    return current?.status === "ready" ? current : undefined
  })
  const handleScrollContainerRef = (container: HTMLDivElement | null) => {
    scrollContainerRef.current = container
    setScrollContainer(container)
  }
  const overlayScrollRef = useOverlayScrollbars<HTMLDivElement>(handleScrollContainerRef)
  const close = () => {
    setState(null)
  }
  const handleBoardChange = (boardId: string) => {
    void navigate({ to: "/board/$boardId", params: { boardId }, search: { layer: "now" } })
  }
  const handleCreationStart = async (cardId: string, feedElement: HTMLElement | null) => {
    setIsCelebrating(true)
    try {
      await animateCardToBoard(cardId, feedElement)
    } catch (error) {
      console.error("Failed to animate the new LiveCard", error)
    }
  }
  createEffect(() => [loadingFeedUrl(), i18n.t] as const, ([currentLoadingFeedUrl, currentT]) => {
    if (!currentLoadingFeedUrl)
      return
    let isCancelled = false
    void actions.feed.get({ feedId: RSS_FEED_ID })
      .then((source) => {
        if (!isCancelled) {
          setState({
            status: "ready",
            suggestion: {
              id: `external-rss:${currentLoadingFeedUrl}`,
              ruleId: "external-rss",
              kind: "rss",
              feedId: RSS_FEED_ID,
              patch: { params: { url: currentLoadingFeedUrl } },
              feed: source,
            },
          })
        }
      })
      .catch((error: unknown) => {
        if (!isCancelled) {
          setState({
            status: "error",
            message: error instanceof Error
              ? error.message
              : currentT("prepareRssFeedFailed"),
          })
        }
      })
    return () => {
      isCancelled = true
    }
  })
  return (
    <>
      {!state()
        ? null
        : (
            <ScrollProgressProvider rootScrollContainer={scrollContainer()} rootScrollContainerRef={scrollContainerRef}>
              <Dialog
                open
                onOpenChange={(open) => {
                  if (!open)
                    close()
                }}
              >
                <DialogContent ref={overlayScrollRef} variant="bare" radius={0} class="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-100" overlayClassName={isCelebrating() ? "pointer-events-none opacity-0" : undefined} surfaceClassName={isCelebrating() ? "min-h-0 overflow-visible opacity-0" : "min-h-0 overflow-visible"}>
                  <DialogTitle class="sr-only">{i18n.t("radarTitle")}</DialogTitle>
                  <DialogDescription class="sr-only">
                    {i18n.t("radarRssDescription")}
                  </DialogDescription>
                  {state()!.status === "loading" && (
                    <div class="flex min-h-40 items-center justify-center text-sm text-muted-foreground">
                      {i18n.t("preparingRssFeed")}
                    </div>
                  )}
                  {state()!.status === "error" && (
                    <div class="flex min-h-40 flex-col items-center justify-center gap-1 px-6 text-center">
                      <span class="font-medium text-foreground">{i18n.t("rssFeedUnavailable")}</span>
                      <span class="text-xs text-muted-foreground">{errorState()!.message}</span>
                    </div>
                  )}
                  {state()!.status === "ready" && (<RadarDeck suggestions={[readyState()!.suggestion]} onCreationStart={handleCreationStart} onBoardChange={handleBoardChange} onCreated={close} />)}
                </DialogContent>
              </Dialog>
            </ScrollProgressProvider>
          )}
    </>
  )
}
