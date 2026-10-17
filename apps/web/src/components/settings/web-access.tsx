import type { WebAccessSettings, WebAccessUpdate, WebPortCheck } from "@newsnext/application/web-settings"
import { isWebPort } from "@newsnext/application/web-settings"
import { Button } from "@newsnext/ui/components/button"
import { Input } from "@newsnext/ui/components/input"
import { Switch } from "@newsnext/ui/components/switch"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import { ConfigSection } from "@/components/common/config-section"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useI18n } from "@/hooks/use-i18n"
import { copyText } from "@/lib/clipboard"
import { daemonCall, daemonFetch } from "@/lib/daemon"
import { isDesktop } from "@/lib/desktop"

const QUERY_KEY = ["web-access"]

export function WebAccessSettingsSection() {
  const { t } = useI18n()
  const settings = useQuery({
    queryKey: QUERY_KEY,
    queryFn: ({ signal }) => daemonCall<WebAccessSettings>("app.webAccess", {}, signal),
    retry: false,
  })
  return (
    <ConfigSection title={t("webAccess")}>
      {settings.isPending
        ? <p role="status" className="text-sm text-muted-foreground">{t("loadingConnections")}</p>
        : settings.isError
          ? (
              <div className="space-y-3">
                <p role="alert" className="text-sm text-destructive">{t("loadWebAccessFailed")}</p>
                <Button
                  variant="outline"
                  onClick={() => {
                    void settings.refetch()
                  }}
                >
                  {t("retry")}
                </Button>
              </div>
            )
          : <WebAccessForm settings={settings.data} />}
    </ConfigSection>
  )
}

function WebAccessForm({ settings }: { settings: WebAccessSettings }) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const [pendingEnable, setPendingEnable] = useState(false)
  const [password, setPassword] = useState("")
  const [saved, setSaved] = useState(false)
  const action = useAsyncAction(t("saveWebAccessFailed"))
  const disabled = settings.readonly || action.isPending
  const showPassword = settings.enabled && (settings.requirePassword || pendingEnable)

  const apply = async (update: Partial<WebAccessUpdate>): Promise<void> => {
    const result = await daemonCall<WebAccessSettings>("app.updateWebAccess", {
      enabled: settings.enabled,
      lanAccess: settings.lanAccess,
      requirePassword: settings.requirePassword,
      ...update,
    })
    queryClient.setQueryData(QUERY_KEY, result)
    if (result.port !== settings.port) return
    if (!result.enabled) {
      setPassword("")
      setPendingEnable(false)
      setSaved(false)
    }
    if (update.password) {
      setPassword("")
      setPendingEnable(false)
      setSaved(true)
    }
    if (!isDesktop()) {
      if (!result.enabled) {
        location.reload()
      } else if (result.requirePassword && (update.password || !settings.requirePassword)) {
        const response = await daemonFetch("/api/auth")
        const auth = await response.json() as { requireToken?: boolean }
        if (auth.requireToken) location.reload()
      }
    }
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        void action.run(() => apply({ requirePassword: true, password }))
      }}
      onChange={() => setSaved(false)}
    >
      <div className="space-y-1.5">
        <label className="flex items-center justify-between gap-4 text-sm" htmlFor="web-access-enabled">
          {t("webAccessEnabled")}
          <Switch
            id="web-access-enabled"
            checked={settings.enabled}
            onCheckedChange={(value) => {
              void action.run(() => apply({ enabled: value }))
            }}
            disabled={disabled}
          />
        </label>
        <p className="text-xs leading-5 text-muted-foreground">{t("webAccessEnabledDescription")}</p>
      </div>
      {settings.enabled && (
        <div className="space-y-4">
          <CopyAddress address={settings.localAddress} />
          <div className="space-y-1.5">
            <label className="flex items-center justify-between gap-4 text-sm" htmlFor="web-lan-access">
              {t("lanAccess")}
              <Switch
                id="web-lan-access"
                checked={settings.lanAccess}
                onCheckedChange={(value) => {
                  void action.run(() => apply({ lanAccess: value }))
                }}
                disabled={disabled || settings.hostManaged}
              />
            </label>
            <p className="text-xs leading-5 text-muted-foreground">{t("lanAccessDescription")}</p>
            {settings.hostManaged && <p className="text-xs text-muted-foreground">{t("lanAccessManaged")}</p>}
          </div>
          {settings.lanAccess && (
            <div className="space-y-1 text-sm">
              {settings.addresses.length
                ? settings.addresses.map(address => <CopyAddress key={address} address={address} />)
                : <p className="text-muted-foreground">{t("noLanAddresses")}</p>}
            </div>
          )}
          <label className="flex items-center justify-between gap-4 text-sm" htmlFor="web-password-required">
            {t("webRequirePassword")}
            <Switch
              id="web-password-required"
              checked={showPassword}
              onCheckedChange={(value) => {
                setSaved(false)
                setPassword("")
                action.resetError()
                if (value && !settings.hasPassword) {
                  setPendingEnable(true)
                  return
                }
                if (pendingEnable && !settings.requirePassword) {
                  setPendingEnable(false)
                  return
                }
                void action.run(() => apply({ requirePassword: value }))
              }}
              disabled={disabled}
            />
          </label>
          {showPassword && (
            <>
              <div className="space-y-2">
                <label className="block text-sm" htmlFor="web-access-password">{settings.hasPassword ? t("webNewPassword") : t("webPassword")}</label>
                <Input
                  id="web-access-password"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={event => setPassword(event.target.value)}
                  required
                  minLength={8}
                  maxLength={256}
                  disabled={disabled}
                />
                <p className="text-xs leading-5 text-muted-foreground">{pendingEnable ? t("webPasswordEnableDescription") : t("webPasswordDescription")}</p>
              </div>
              <div className="flex items-center gap-3">
                <Button type="submit" disabled={disabled || password.length < 8 || password.length > 256}>
                  {action.isPending ? t("webSaving") : settings.hasPassword ? t("webChangePassword") : t("webSetPassword")}
                </Button>
                {saved && <span role="status" className="text-xs text-muted-foreground">{t("webPasswordUpdated")}</span>}
              </div>
            </>
          )}
        </div>
      )}
      <WebPortSettings settings={settings} disabled={disabled} onApply={port => action.run(() => apply({ port }))} />
      {action.error && <p role="alert" className="break-words text-sm text-destructive">{action.error}</p>}
    </form>
  )
}

function CopyAddress({ address }: { address: string }) {
  const { t } = useI18n()
  const [feedback, setFeedback] = useState<"copied" | "failed">()
  useEffect(() => {
    if (!feedback) return
    const timeout = window.setTimeout(setFeedback, 2500, undefined)
    return () => window.clearTimeout(timeout)
  }, [feedback])

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <Button
        type="button"
        variant="link"
        size="icon-fit"
        className="max-w-full justify-start text-left font-normal whitespace-normal break-all"
        title={t("copyWebAddress")}
        aria-label={`${t("copyWebAddress")}: ${address}`}
        onClick={() => {
          setFeedback(undefined)
          void copyText(address).then(() => setFeedback("copied"), () => setFeedback("failed"))
        }}
      >
        {address}
      </Button>
      <span aria-live="polite" className={feedback === "failed" ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
        {feedback === "copied" ? t("webAddressCopied") : feedback === "failed" ? t("copyWebAddressFailed") : null}
      </span>
    </div>
  )
}

function WebPortSettings({ settings, disabled, onApply }: {
  settings: WebAccessSettings
  disabled: boolean
  onApply: (port: number) => Promise<boolean>
}) {
  const { t } = useI18n()
  const [draft, setDraft] = useState<string>()
  const value = draft ?? String(settings.port)
  const port = Number(value)
  const candidate = isWebPort(port) && port !== settings.port
  const key = `${value}:${settings.port}:${settings.lanAccess}:${settings.enabled}`
  const [check, setCheck] = useState<{ key: string, result?: WebPortCheck }>()
  const result = check?.key === key ? check.result : undefined
  const checking = candidate && !result && check?.key !== key
  const failed = check?.key === key && !result
  const canApply = !disabled && !settings.portManaged && candidate && result?.available === true
  useEffect(() => {
    if (!candidate || disabled || settings.portManaged) return
    const controller = new AbortController()
    const timeout = window.setTimeout(() => {
      void daemonCall<WebPortCheck>("app.checkWebPort", { port }, controller.signal).then((result) => {
        if (!controller.signal.aborted) setCheck({ key, result })
      }, () => {
        if (!controller.signal.aborted) setCheck({ key })
      })
    }, 300)
    return () => {
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [candidate, disabled, key, port, settings.portManaged])
  const apply = async (): Promise<void> => {
    if (canApply && await onApply(port)) setDraft(undefined)
  }
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label htmlFor="web-port" className="text-sm">{t("webPort")}</label>
        <div className="flex items-center gap-2">
          <Input
            id="web-port"
            type="number"
            inputMode="numeric"
            min={1}
            max={65535}
            step={1}
            className="w-24"
            value={value}
            onChange={(event) => {
              setCheck(undefined)
              setDraft(event.target.value)
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault()
                void apply()
              }
            }}
            disabled={disabled || settings.portManaged}
          />
          <Button
            type="button"
            variant="outline"
            disabled={!canApply}
            onClick={() => {
              void apply()
            }}
          >
            {t("webApplyPort")}
          </Button>
        </div>
      </div>
      <p className="text-xs leading-5 text-muted-foreground">{settings.portManaged ? t("webPortManaged") : t("webPortDescription")}</p>
      {candidate && !settings.portManaged && (
        <p role="status" className={result?.available === false || failed ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
          {checking ? t("webPortChecking") : failed ? t("webPortCheckFailed") : result?.available ? t("webPortAvailable") : result?.reason === "inUse" ? t("webPortInUse") : result?.reason === "permissionDenied" ? t("webPortDenied") : t("webPortUnavailable")}
        </p>
      )}
    </div>
  )
}
