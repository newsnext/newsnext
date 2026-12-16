import { resolveLocale } from "@newsnext/application/i18n/locale"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { Button } from "@newsnext/ui/components/button"
import { Card } from "@newsnext/ui/components/card"
import { Input } from "@newsnext/ui/components/input"
import { createSignal } from "solid-js"
import { normalizeBackend } from "@/lib/daemon"
import { renderPersistentSolidRoot } from "@/lib/solid-root"
import { en } from "@/lib/i18n/resources/en"
import { zhCN } from "@/lib/i18n/resources/zh-CN"
import { zhTW } from "@/lib/i18n/resources/zh-TW"

interface BackendConnectionProps {
  connect: (address: string) => Promise<void>
  initialAddress?: string
  initialError?: string
}

export function renderBackendConnection(props: BackendConnectionProps) {
  return renderPersistentSolidRoot(document.getElementById("root")!, () => <BackendConnection {...props} />)
}

function BackendConnection(props: BackendConnectionProps) {
  const locale = resolveLocale(navigator.languages[0] ?? navigator.language)
  const copy = locale === "zh-CN" ? zhCN : locale === "zh-TW" ? zhTW : en
  document.documentElement.lang = locale
  const initialAddress = props.initialAddress
    ?? (import.meta.env.MODE === "hosted" ? `http://localhost:${appEnvironment(import.meta.env.PROD).webPort}` : location.origin)
  const [pending, setPending] = createSignal(false)
  const [error, setError] = createSignal(() => props.initialError ?? "")

  async function connect(address: string) {
    setPending(true)
    setError("")
    try {
      await props.connect(normalizeBackend(address))
    } catch (cause) {
      setError(`${copy.backendFailed} ${cause instanceof Error ? cause.message : String(cause)}`)
      setPending(false)
    }
  }

  return (
    <main class="grid min-h-dvh place-items-center px-5 py-12">
      <Card class="w-full max-w-sm gap-6 p-7">
        <div class="space-y-2">
          <h1 class="text-xl font-semibold">{copy.backendTitle}</h1>
          <p class="text-sm text-muted-foreground">{copy.backendDescription}</p>
        </div>
        <form
          class="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            void connect(String(new FormData(event.currentTarget).get("address")))
          }}
        >
          <label class="flex flex-col gap-2 text-sm">
            {copy.backendAddress}
            <Input type="url" required autocomplete="url" spellcheck={false} name="address" defaultValue={initialAddress} onValueChange={() => setError("")} disabled={pending()} />
          </label>
          <Button type="submit" class="w-full" disabled={pending()}>{pending() ? copy.backendConnecting : error() ? copy.retry : copy.backendConnect}</Button>
          {error() && <p role="alert" class="break-words text-sm text-destructive">{error()}</p>}
        </form>
        <p class="text-xs text-muted-foreground">{copy.backendHelp}</p>
      </Card>
    </main>
  )
}
