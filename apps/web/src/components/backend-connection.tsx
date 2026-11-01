import { resolveLocale } from "@newsnext/application/i18n/locale"
import { Button } from "@newsnext/ui/components/button"
import { Card } from "@newsnext/ui/components/card"
import { Input } from "@newsnext/ui/components/input"
import { createSignal } from "solid-js"
import { BACKEND_STORAGE_KEY, normalizeBackend } from "@/lib/daemon"
import { en } from "@/lib/i18n/resources/en"
import { zhCN } from "@/lib/i18n/resources/zh-CN"
import { zhTW } from "@/lib/i18n/resources/zh-TW"
import "@/styles/index.css"

type Connect = (address: string, token: string) => Promise<void>
export function BackendConnection(props: {
  connect: Connect
  initialError?: string
}) {
  const locale = resolveLocale(navigator.languages[0] ?? navigator.language)
  const copy = locale === "zh-CN" ? zhCN : locale === "zh-TW" ? zhTW : en
  document.documentElement.lang = locale
  const [address, setAddress] = createSignal((() => localStorage.getItem(BACKEND_STORAGE_KEY) ?? (import.meta.env.MODE === "hosted" ? "http://127.0.0.1:7332" : location.origin))())
  const [token, setToken] = createSignal("")
  const [pending, setPending] = createSignal(false)
  const [error, setError] = createSignal(() => props.initialError ?? "")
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
            setPending(true)
            setError("")
            void Promise.resolve().then(() => props.connect(normalizeBackend(address()), token())).catch((cause) => {
              setError(`${copy.backendFailed} ${cause instanceof Error ? cause.message : String(cause)}`)
              setPending(false)
            })
          }}
        >
          <label class="flex flex-col gap-2 text-sm">
            {copy.backendAddress}
            <Input type="url" required autocomplete="url" spellcheck={false} value={address()} onInput={event => setAddress(event.target.value)} disabled={pending()} />
          </label>
          <label class="flex flex-col gap-2 text-sm">
            {copy.backendToken}
            <Input type="password" autocomplete="current-password" value={token()} onInput={event => setToken(event.target.value)} disabled={pending()} />
          </label>
          <Button type="submit" class="w-full" disabled={pending()}>{pending() ? copy.backendConnecting : copy.backendConnect}</Button>
          {error() && <p role="alert" class="break-words text-sm text-destructive">{error()}</p>}
        </form>
        <p class="text-xs text-muted-foreground">{copy.backendHelp}</p>
      </Card>
    </main>
  )
}
