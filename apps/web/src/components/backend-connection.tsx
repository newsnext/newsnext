import { resolveLocale } from "@newsnext/application/i18n/locale"
import { Button } from "@newsnext/ui/components/button"
import { Card } from "@newsnext/ui/components/card"
import { Input } from "@newsnext/ui/components/input"
import { createSignal } from "solid-js"
import { i18next } from "@/lib/i18n"
import { renderPersistentSolidRoot } from "@/lib/solid-root"

interface BackendConnectionProps {
  connect: (address: string) => Promise<void>
  initialAddress: string
  initialError?: string
}

export function renderBackendConnection(props: BackendConnectionProps) {
  return renderPersistentSolidRoot(document.getElementById("root")!, () => <BackendConnection {...props} />)
}

function BackendConnection(props: BackendConnectionProps) {
  const locale = resolveLocale(navigator.languages[0] ?? navigator.language)
  const t = i18next.getFixedT(locale)
  document.documentElement.lang = locale
  const [pending, setPending] = createSignal(false)
  const [error, setError] = createSignal(() => props.initialError ?? "")

  async function connect(address: string) {
    setPending(true)
    setError("")
    try {
      await props.connect(address)
    } catch (cause) {
      setError(`${t("backendFailed")} ${cause instanceof Error ? cause.message : String(cause)}`)
      setPending(false)
    }
  }

  return (
    <main class="grid min-h-dvh place-items-center px-5 py-12">
      <Card class="w-full max-w-sm gap-6 p-7">
        <div class="space-y-2">
          <h1 class="text-xl font-semibold">{t("backendTitle")}</h1>
          <p class="text-sm text-muted-foreground">{t("backendDescription")}</p>
        </div>
        <form
          class="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            void connect(String(new FormData(event.currentTarget).get("address")))
          }}
        >
          <label class="flex flex-col gap-2 text-sm">
            {t("backendAddress")}
            <Input type="url" required autocomplete="url" spellcheck={false} name="address" defaultValue={props.initialAddress} onValueChange={() => setError("")} disabled={pending()} />
          </label>
          <Button type="submit" class="w-full" disabled={pending()}>{pending() ? t("backendConnecting") : error() ? t("retry") : t("backendConnect")}</Button>
          {error() && <p role="alert" class="break-words text-sm text-destructive">{error()}</p>}
        </form>
        <p class="text-xs text-muted-foreground">{t("backendHelp")}</p>
      </Card>
    </main>
  )
}
