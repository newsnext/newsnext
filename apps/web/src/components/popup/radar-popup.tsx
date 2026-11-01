import type { JSX } from "@solidjs/web"
import { Button } from "@newsnext/ui/components/button"
import { ThemeIcon } from "@newsnext/ui/components/theme-icon"
import { useOverlayScrollbars } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo, createSignal } from "solid-js"
import { ScrollProgressProvider } from "@/components/common/scroll-progress-provider"
import { PhGear, PhHouse } from "@/components/icons/ph"
import { RadarDeck } from "@/components/popup/radar-deck"
import { useBrowserConnection } from "@/hooks/use-browser-connection"
import { useCurrentTabRadarSuggestions } from "@/hooks/use-current-tab-radar-suggestions"
import { useI18n } from "@/hooks/use-i18n"
import { openAppTab } from "@/lib/app-tab"
import { openSettings } from "@/lib/settings"

interface RadarPopupHeaderProps {
  isScanning: boolean
}
function RadarPopupHeader(props: RadarPopupHeaderProps): JSX.Element {
  const i18n = useI18n()
  const connection = useBrowserConnection()
  const selected = createMemo(() => connection.data?.browsers.find(browser => browser.id === connection.data?.selectedBrowserId))
  const browserLabel = createMemo(() => selected() ? `${i18n.t("usingBrowser")}: ${selected()!.browser}` : i18n.t("browserDisconnected"))
  const statusLabel = createMemo(() => props.isScanning
    ? i18n.t("radarScanning")
    : i18n.t("radarTitle"))
  return (
    <div class="relative z-20 flex h-8 shrink-0 items-center justify-between gap-2 px-5">
      <div class="flex min-w-0 items-center gap-2 text-base font-bold text-muted-foreground" role="status">
        <ThemeIcon class="size-5 shrink-0" color="red" />
        <span class="truncate">{statusLabel()}</span>
      </div>
      <div class="flex min-w-0 items-center gap-1">
        <Button variant="transparent" size="sm" class="min-w-0 max-w-40 text-xs text-muted-foreground" title={browserLabel()} onClick={() => void openSettings("connections")}><span class="truncate">{browserLabel()}</span></Button>
        <Button variant="transparent" size="icon-sm" onClick={() => void openAppTab()} aria-label={i18n.t("openNewsNext")} title={i18n.t("openNewsNext")} class="island-pill text-primary">
          <PhHouse class="size-5" />
        </Button>
        <Button variant="transparent" size="icon-sm" onClick={() => void openSettings()} aria-label={i18n.t("openOptions")} title={i18n.t("openOptions")} class="island-pill text-muted-foreground hover:text-foreground">
          <PhGear class="size-5" />
        </Button>
      </div>
    </div>
  )
}
export function RadarPopup() {
  const i18n = useI18n()
  const scrollContainerRef = { current: null as HTMLElement | null }
  const [scrollContainer, setScrollContainer] = createSignal<HTMLElement | null>(null)
  const handleScrollContainerRef = (container: HTMLElement | null) => {
    scrollContainerRef.current = container
    setScrollContainer(container)
  }
  const overlayScrollRef = useOverlayScrollbars(handleScrollContainerRef)
  const radarQuery = useCurrentTabRadarSuggestions()
  const hasSuggestions = createMemo(() => (radarQuery.suggestions?.length ?? 0) > 0)
  return (
    <ScrollProgressProvider rootScrollContainer={scrollContainer()} rootScrollContainerRef={scrollContainerRef}>
      <main ref={overlayScrollRef} data-expanded={hasSuggestions() ? "true" : "false"} class={cn("grid-texture-background relative flex min-h-0 flex-col gap-2 overflow-y-auto bg-background p-2 text-foreground zenith-theme-400", hasSuggestions() ? "h-full" : radarQuery.error ? "min-h-40" : "h-16")}>
        <RadarPopupHeader isScanning={radarQuery.suggestions === null} />
        {radarQuery.error && (
          <div class="mx-2 space-y-2 rounded-2xl bg-background/70 p-4 text-sm" role="alert">
            <p class="font-semibold">{i18n.t("radarScanFailed")}</p>
            <p class="break-words text-xs text-muted-foreground">{radarQuery.error}</p>
            <Button size="sm" variant="ghost" onClick={radarQuery.retry}>{i18n.t("retry")}</Button>
          </div>
        )}
        <RadarDeck suggestions={radarQuery.suggestions ?? []} />
      </main>
    </ScrollProgressProvider>
  )
}
