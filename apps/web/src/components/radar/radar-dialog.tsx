import type { RadarConnection } from "@/hooks/use-radar-suggestions"
import type { RadarRequest } from "@/hooks/use-radar-launch"
import { Button } from "@newsnext/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@newsnext/ui/components/dialog"
import { PhCircleDashed, PhGear } from "@newsnext/ui/components/icons"
import { createEffect, createSignal, onCleanup, Show } from "solid-js"
import { ScrollProgressProvider } from "@/components/common/scroll-progress-provider"
import { RadarDeck } from "@/components/radar/radar-deck"
import { useI18n } from "@/hooks/use-i18n"
import { useRadarSuggestions } from "@/hooks/use-radar-suggestions"
import { connectionLabel } from "@/lib/browser-connection"
import { daemonRequest } from "@/lib/daemon"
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
          <Show when={query.connection} keyed>{connection => <RadarConnectionName connection={connection} />}</Show>
          {query.error && (
            <div class="flex max-h-[calc(100dvh-2rem)] min-h-40 min-w-0 flex-col items-center justify-center gap-2 overflow-y-auto curve-shell bg-background p-6 text-center text-sm wrap-break-word" role="alert">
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

function RadarConnectionName(props: { connection: RadarConnection }) {
  const i18n = useI18n()
  const [connection, setConnection] = createSignal(props.connection)
  const [draft, setDraft] = createSignal("")
  const [editing, setEditing] = createSignal(false)
  const [pending, setPending] = createSignal(false)
  const [error, setError] = createSignal(false)
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  const save = async (name: string) => {
    if (pending() || !props.connection.renameTicket) return
    setPending(true)
    setError(false)
    try {
      const result = await daemonRequest<RadarConnection>("/api/radar", {
        browserConnectionId: props.connection.id,
        renameTicket: props.connection.renameTicket,
        name: name.trim(),
      }, { signal: controller.signal })
      setConnection(result)
      setEditing(false)
    } catch {
      if (!controller.signal.aborted) setError(true)
    } finally {
      setPending(false)
    }
  }
  return (
    <div class="relative mx-auto mt-2 w-fit max-w-full rounded-2xl bg-background px-3 py-1.5 text-xs popup-surface">
      <Show
        when={editing()}
        fallback={(
          <button
            type="button"
            class="flex max-w-72 items-center gap-1.5 text-muted-foreground hover:text-foreground"
            disabled={!props.connection.renameTicket}
            title={i18n.t("renameConnection")}
            onClick={() => {
              setDraft(connection().name ?? "")
              setEditing(true)
            }}
          >
            <span class="truncate">{connectionLabel(connection(), props.connection.multipleProfiles)}</span>
            {props.connection.renameTicket && <PhGear aria-hidden="true" class="size-3 shrink-0" />}
          </button>
        )}
      >
        <form
          class="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void save(draft())
          }}
        >
          <input name="name" class="min-w-0 flex-1 bg-transparent" value={draft()} onInput={event => setDraft(event.currentTarget.value)} maxlength={48} placeholder={i18n.t("connectionName")} aria-label={i18n.t("connectionName")} />
          <button
            type="button"
            disabled={pending()}
            onClick={() => {
              setError(false)
              setEditing(false)
            }}
          >
            {i18n.t("cancel")}
          </button>
          <button type="submit" disabled={pending()}>{i18n.t("save")}</button>
        </form>
        {error() && <p role="alert">{i18n.t("renameConnectionFailed")}</p>}
      </Show>
    </div>
  )
}
