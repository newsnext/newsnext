import { Button } from "@newsnext/ui/components/button"
import { useOverlayScrollbars } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { createMemo, createSignal, onSettled } from "solid-js"
import { ScrollProgressProvider } from "@/components/common/scroll-progress-provider"
import { RadarDeck } from "@/components/radar/radar-deck"
import { useI18n } from "@/hooks/use-i18n"
import { useRadarSuggestions } from "@/hooks/use-radar-suggestions"
import { closeRadarWindow } from "@/lib/radar/window"

export function RadarWindow() {
  const i18n = useI18n()
  const scrollContainerRef = { current: null as HTMLElement | null }
  const [scrollContainer, setScrollContainer] = createSignal<HTMLElement | null>(null)
  const handleScrollContainerRef = (container: HTMLElement | null) => {
    scrollContainerRef.current = container
    setScrollContainer(container)
  }
  const overlayScrollRef = useOverlayScrollbars(handleScrollContainerRef)
  const radarQuery = useRadarSuggestions()
  const hasSuggestions = createMemo(() => (radarQuery.suggestions?.length ?? 0) > 0)
  const [isWindowFocused, setIsWindowFocused] = createSignal(false)
  let main: HTMLElement | undefined
  onSettled(() => {
    let hasFocused = document.hasFocus()
    setIsWindowFocused(hasFocused)
    main?.focus({ preventScroll: true })
    const focus = () => {
      setIsWindowFocused(true)
      if (!hasFocused) {
        hasFocused = true
        main?.focus({ preventScroll: true })
      }
    }
    const blur = () => setIsWindowFocused(false)
    window.addEventListener("focus", focus)
    window.addEventListener("blur", blur)
    return () => {
      window.removeEventListener("focus", focus)
      window.removeEventListener("blur", blur)
    }
  })
  return (
    <ScrollProgressProvider rootScrollContainer={scrollContainer()} rootScrollContainerRef={scrollContainerRef}>
      <main
        ref={(node) => {
          main = node
          overlayScrollRef(node)
        }}
        tabindex={-1}
        class="radar-window relative flex h-full min-h-0 flex-col overflow-x-hidden overflow-y-auto bg-background px-3 pb-3 text-foreground outline-none"
      >
        <h1 class="sr-only">{i18n.t("radarTitle")}</h1>
        <button type="button" class="radar-window-close" data-window-focused={isWindowFocused() ? "true" : "false"} aria-label={i18n.t("close")} title={i18n.t("close")} onClick={() => void closeRadarWindow()}>
          <span class="radar-window-close-dot">
            <svg class="radar-window-close-mark" width="6" height="6" viewBox="0 0 6 6" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" aria-hidden="true">
              <path d="m.8.8 4.4 4.4m0-4.4L.8 5.2" />
            </svg>
          </span>
        </button>
        {!hasSuggestions() && <div aria-hidden="true" class="radar-window-toolbar shrink-0" />}
        <RadarDeck layout="window" suggestions={radarQuery.suggestions ?? []} onCreated={() => void closeRadarWindow()} />
        {radarQuery.error && (
          <div class="mx-2 space-y-2 rounded-2xl bg-background/70 p-4 text-sm" role="alert">
            <p class="font-semibold">{i18n.t("radarScanFailed")}</p>
            <p class="break-words text-xs text-muted-foreground">{radarQuery.error}</p>
            <Button size="sm" variant="ghost" onClick={radarQuery.retry}>{i18n.t("retry")}</Button>
          </div>
        )}
        {!hasSuggestions() && !radarQuery.error && radarQuery.suggestions !== null && (
          <p class="flex flex-1 items-center justify-center text-sm text-muted-foreground">{i18n.t("radarEmpty")}</p>
        )}
      </main>
    </ScrollProgressProvider>
  )
}
