import { Button } from "@newsnext/ui/components/button"
import { Card } from "@newsnext/ui/components/card"
import { Input } from "@newsnext/ui/components/input"
import { createSignal, Show } from "solid-js"
import { localWebFallback } from "@/lib/backend"
import { i18next } from "@/lib/i18n"
import { renderPersistentSolidRoot } from "@/lib/solid-root"
import { PhInfoDuotone, PhMonitor, PhWarningCircle } from "@/components/icons/ph"

interface ConnectProps {
  connect: (address: string) => Promise<void>
  initialAddress: string
  initialError?: unknown
}

export function renderConnect(props: ConnectProps) {
  return renderPersistentSolidRoot(document.getElementById("root")!, () => <Connect {...props} />)
}

function Connect(props: ConnectProps) {
  const locale = "en"
  const t = i18next.getFixedT(locale)
  document.documentElement.lang = locale
  const [pending, setPending] = createSignal(false)
  const [error, setError] = createSignal(() => props.initialError === undefined
    ? undefined
    : connectionError(props.initialAddress, props.initialError))

  function connectionError(address: string, cause: unknown) {
    const href = localWebFallback(address)
    if (href && cause instanceof TypeError && navigator.vendor === "Apple Computer, Inc." && /Version\/.*Safari\//.test(navigator.userAgent))
      return { message: t("backendSafariFailed"), href }
    const detail = cause instanceof Error ? cause.message : String(cause)
    return { message: `${t("backendFailed")} ${detail}`, href }
  }

  async function connect(address: string) {
    setPending(true)
    setError(undefined)
    try {
      await props.connect(address)
    } catch (cause) {
      setError(connectionError(address, cause))
      setPending(false)
    }
  }

  return (
    <main class="grid min-h-dvh place-items-center px-5 py-12">
      <div class="w-full min-w-0 max-w-[26rem] curve-panel dialog-elevation">
        <Card class="gap-0 py-0 dialog-surface">
          <header class="flex flex-col items-center px-(--inset-page) pt-(--inset-page) text-center">
            <img src="/icon/red.svg" alt="" width="60" height="60" class="mb-4 drop-shadow-md" />
            <h1 class="text-2xl font-semibold tracking-tight">{t("backendTitle")}</h1>
            <p class="mt-2 max-w-xs text-sm leading-relaxed text-balance text-muted-foreground">{t("backendDescription")}</p>
          </header>
          <form
            class="space-y-4 p-(--inset-page)"
            aria-busy={pending() ? "true" : "false"}
            onInput={() => setError(undefined)}
            onSubmit={(event) => {
              event.preventDefault()
              void connect(String(new FormData(event.currentTarget).get("address")))
            }}
          >
            <label class="flex flex-col gap-2 text-sm font-medium">
              {t("backendAddress")}
              <span class="relative">
                <PhMonitor class="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground" />
                <Input class="h-11 pl-11 font-normal" type="url" required autocomplete="url" spellcheck={false} name="address" defaultValue={props.initialAddress} disabled={pending()} aria-describedby="connection-hint" />
              </span>
            </label>
            <Button type="submit" class="h-11 w-full" disabled={pending()}>
              {pending() && <span aria-hidden="true" class="size-4 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin" />}
              {pending() ? t("backendConnecting") : error() ? t("retry") : t("backendConnect")}
            </Button>
          </form>
          <footer id="connection-hint" class="border-t border-border/50 bg-foreground/3 px-(--inset-page) py-4">
            <Show
              when={error()}
              keyed
              fallback={(
                <p class="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
                  <PhInfoDuotone class="size-4 translate-y-1/8 shrink-0" />
                  {t("backendHelp")}
                </p>
              )}
            >
              {failure => (
                <div role="alert" class="flex items-start gap-2 text-sm">
                  <PhWarningCircle class="size-4 translate-y-1/8 shrink-0 text-destructive" />
                  <div class="min-w-0 space-y-2">
                    <p class="select-text [overflow-wrap:anywhere]">{failure.message}</p>
                    {failure.href && (
                      <a class="block curve-mark font-medium underline decoration-current/40 underline-offset-4 hover:decoration-current focus-visible:ring-2 focus-visible:ring-theme-400" href={failure.href} referrerpolicy="no-referrer">
                        {t("backendLocalHelp")}
                        <span class="mt-1 block break-all text-xs font-normal text-muted-foreground">{failure.href}</span>
                      </a>
                    )}
                  </div>
                </div>
              )}
            </Show>
          </footer>
        </Card>
      </div>
    </main>
  )
}
