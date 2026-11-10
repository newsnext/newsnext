import type { DesktopRadarRequest } from "@/lib/mygo.gen"
import { Button } from "@newsnext/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@newsnext/ui/components/dialog"
import { cn } from "@newsnext/ui/lib/utils"
import { useNavigate } from "@tanstack/solid-router"
import { createEffect, createSignal, onCleanup, onSettled, Show } from "solid-js"
import { ScrollProgressProvider } from "@/components/common/scroll-progress-provider"
import { RadarDeck } from "@/components/radar/radar-deck"
import { useI18n } from "@/hooks/use-i18n"
import { useRadarSuggestions } from "@/hooks/use-radar-suggestions"
import { Desktop } from "@/lib/mygo.gen"
import { animateRadarCreation } from "@/lib/radar/creation-animation"
import { subscribeToRadarRequests } from "@/lib/radar/desktop"

export function RadarDialog() {
  const [request, setRequest] = createSignal<DesktopRadarRequest | null>(null)
  onSettled(() => subscribeToRadarRequests(setRequest))
  return (
    <Show when={request()} keyed>
      {request => <RadarDialogContent request={request} onClose={() => setRequest(null)} />}
    </Show>
  )
}

function RadarDialogContent(props: { request: DesktopRadarRequest, onClose: () => void }) {
  const i18n = useI18n()
  const navigate = useNavigate()
  const query = useRadarSuggestions(() => props.request)
  const [creating, setCreating] = createSignal(false)
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  const viewportRef = { current: null as HTMLDivElement | null }
  const [viewport, setViewport] = createSignal<HTMLDivElement | null>(null)
  const handleViewportRef = (element: HTMLDivElement) => {
    viewportRef.current = element
    setViewport(element)
  }
  createEffect(() => [query.suggestions?.length ?? null, query.error, props.request.revision, props.onClose] as const, ([suggestionCount, error, revision, close]) => {
    if (suggestionCount === null && !error) return
    void Desktop.acknowledgeRadar(revision).catch(console.error)
    if (!error && suggestionCount === 0) {
      close()
      void navigate({ to: "/" }).catch(console.error)
    }
  })
  const handleCreated = async (cardId: string, boardId: string, preview: HTMLElement | null) => {
    try {
      await animateRadarCreation(cardId, preview, async () => {
        setCreating(true)
        await navigate({ to: "/board/$boardId", params: { boardId }, search: { layer: "now" } })
      }, controller.signal)
    } catch (error) {
      if (!controller.signal.aborted) console.error("Failed to animate the new LiveCard", error)
    } finally {
      if (!controller.signal.aborted) props.onClose()
    }
  }
  return (
    <ScrollProgressProvider rootScrollContainer={viewport()} rootScrollContainerRef={viewportRef}>
      <Dialog open={(query.suggestions?.length ?? 0) > 0 || Boolean(query.error)} onOpenChange={open => !open && props.onClose()}>
        <DialogContent
          ref={handleViewportRef}
          variant="bare"
          radius={0}
          class={cn("min-h-0 min-w-0 w-100 overflow-visible sm:max-w-100", creating() && "pointer-events-none opacity-0")}
          overlayClassName={creating() ? "pointer-events-none opacity-0" : undefined}
          surfaceClassName="block h-auto min-h-0 min-w-0 overflow-visible"
        >
          <DialogTitle class="sr-only">{i18n.t("radarTitle")}</DialogTitle>
          <DialogDescription class="sr-only">{i18n.t("radarSuggestions")}</DialogDescription>
          <RadarDeck suggestions={query.suggestions ?? []} onCreated={handleCreated} />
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
