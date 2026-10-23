import { resolveLocale } from "@newsnext/application/i18n/locale"
import { Button } from "@newsnext/ui/components/button"
import { Card } from "@newsnext/ui/components/card"
import { Input } from "@newsnext/ui/components/input"
import { useState } from "react"
import { BACKEND_STORAGE_KEY, normalizeBackend } from "@/lib/daemon"
import { en } from "@/lib/i18n/resources/en"
import { zhCN } from "@/lib/i18n/resources/zh-CN"
import { zhTW } from "@/lib/i18n/resources/zh-TW"
import "@/styles/index.css"

type Connect = (address: string, token: string) => Promise<void>

export function BackendConnection({ connect, initialError }: { connect: Connect, initialError?: string }) {
  const locale = resolveLocale(navigator.languages[0] ?? navigator.language)
  const copy = locale === "zh-CN" ? zhCN : locale === "zh-TW" ? zhTW : en
  document.documentElement.lang = locale
  const [address, setAddress] = useState(() => localStorage.getItem(BACKEND_STORAGE_KEY) ?? (import.meta.env.MODE === "hosted" ? "http://127.0.0.1:7332" : location.origin))
  const [token, setToken] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState(initialError ?? "")
  return (
    <main className="grid min-h-dvh place-items-center px-5 py-12">
      <Card className="w-full max-w-sm gap-6 p-7">
        <div className="space-y-2">
          <h1 className="text-xl font-semibold">{copy.backendTitle}</h1>
          <p className="text-sm text-muted-foreground">{copy.backendDescription}</p>
        </div>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            setPending(true)
            setError("")
            void Promise.resolve().then(() => connect(normalizeBackend(address), token)).catch((cause) => {
              setError(`${copy.backendFailed} ${cause instanceof Error ? cause.message : String(cause)}`)
              setPending(false)
            })
          }}
        >
          <label className="flex flex-col gap-2 text-sm">
            {copy.backendAddress}
            <Input type="url" required autoComplete="url" spellCheck={false} value={address} onChange={event => setAddress(event.target.value)} disabled={pending} />
          </label>
          <label className="flex flex-col gap-2 text-sm">
            {copy.backendToken}
            <Input type="password" autoComplete="current-password" value={token} onChange={event => setToken(event.target.value)} disabled={pending} />
          </label>
          <Button type="submit" className="w-full" disabled={pending}>{pending ? copy.backendConnecting : copy.backendConnect}</Button>
          {error && <p role="alert" className="break-words text-sm text-destructive">{error}</p>}
        </form>
        <p className="text-xs text-muted-foreground">{copy.backendHelp}</p>
      </Card>
    </main>
  )
}
