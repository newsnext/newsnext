import type { RadarRequest } from "@/hooks/use-radar-launch"
import { Button } from "@newsnext/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@newsnext/ui/components/dialog"
import { createEffect, createSignal, onCleanup } from "solid-js"
import { ScrollProgressProvider } from "@/components/common/scroll-progress-provider"
import { PhCircleDashed } from "@/components/icons/ph"
import { RadarDeck } from "@/components/radar/radar-deck"
import { useI18n } from "@/hooks/use-i18n"
import { useRadarSuggestions } from "@/hooks/use-radar-suggestions"
import { animateRadarDeck } from "./radar-motion"

export function RadarDialog(props: { request: RadarRequest, onClose: () => void }) {
  const i18n = useI18n()
  const query = useRadarSuggestions(props.request)
  const viewportRef = { current: null as HTMLDivElement | null }
  const [viewport, setViewport] = createSignal<HTMLDivElement | null>(null)
  let closing = false
  let exit: Animation[] = []
  let timeout: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => {
    closing = false
    clearTimeout(timeout)
    for (const animation of exit) animation.cancel()
  })
  const close = (arrival?: Animation[]) => {
    if (closing) return
    closing = true
    const deck = viewportRef.current?.querySelector<HTMLElement>("[data-radar-deck]")
    if (deck) {
      deck.inert = true
      exit = arrival ?? animateRadarDeck(deck, "dismiss")
    }
    const finish = () => {
      if (!closing) return
      closing = false
      clearTimeout(timeout)
      props.onClose()
    }
    if (!exit.length) return finish()
    timeout = setTimeout(finish, arrival ? 550 : 250)
    void Promise.allSettled(exit.map(animation => animation.finished)).then(finish)
  }
  const handleViewportRef = (element: HTMLDivElement) => {
    viewportRef.current = element
    setViewport(element)
  }
  createEffect(() => [query.suggestions?.length ?? null, query.error, props.onClose] as const, ([suggestionCount, error, close]) => {
    if (!error && suggestionCount === 0) {
      close()
    }
  })
  return (
    <ScrollProgressProvider rootScrollContainer={viewport()} rootScrollContainerRef={viewportRef}>
      <Dialog open onOpenChange={open => !open && close()}>
        <DialogContent
          ref={handleViewportRef}
          variant="bare"
          radius={0}
          class="min-h-0 min-w-0 w-100 overflow-visible sm:max-w-100"
          overlayClassName="bg-transparent"
          surfaceClassName="block h-auto min-h-0 min-w-0 overflow-visible"
        >
          <DialogTitle class="sr-only">{i18n.t("radarTitle")}</DialogTitle>
          <DialogDescription class="sr-only">{i18n.t("radarSuggestions")}</DialogDescription>
          {!query.suggestions && !query.error && (
            <div role="status" class="mx-auto flex w-fit items-center gap-2 rounded-full bg-background px-5 py-3 popup-surface">
              <PhCircleDashed class="animate-spin motion-reduce:animate-none" />
              {i18n.t("radarTitle")}
            </div>
          )}
          <RadarDeck suggestions={query.suggestions ?? []} onCreated={close} />
          {query.error && (
            <div class="flex max-h-[calc(100dvh-2rem)] min-h-40 min-w-0 flex-col items-center justify-center gap-2 overflow-y-auto rounded-3xl bg-background px-6 text-center text-sm wrap-break-word" role="alert">
              <p class="font-semibold">{i18n.t("radarScanFailed")}</p>
              <p class="text-xs text-muted-foreground">{query.error}</p>
              <Button size="sm" variant="ghost" onClick={query.retry}>{i18n.t("retry")}</Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </ScrollProgressProvider>
  )
}
