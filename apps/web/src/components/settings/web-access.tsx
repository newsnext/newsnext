import type { WebAccessSettings, WebAccessUpdate, WebPortCheck } from "@newsnext/application/web-settings"
import { isWebPort } from "@newsnext/application/web-settings"
import { Button } from "@newsnext/ui/components/button"
import { Input } from "@newsnext/ui/components/input"
import { Switch } from "@newsnext/ui/components/switch"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { createEffect, createMemo, createSignal } from "solid-js"
import { ConfigSection } from "@/components/common/config-section"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useI18n } from "@/hooks/use-i18n"
import { copyText } from "@/lib/clipboard"
import { daemonCall, daemonFetch } from "@/lib/daemon"
import { isDesktop } from "@/lib/desktop/index"
import { displayQuery } from "@/lib/display-query"

const QUERY_KEY = ["web-access"]
export function WebAccessSettingsSection() {
  const i18n = useI18n()
  const settings = displayQuery(useQuery(() => ({
    queryKey: QUERY_KEY,
    queryFn: queryContext => daemonCall<WebAccessSettings>("app.webAccess", {}, queryContext.signal),
    retry: false,
  })))
  return (
    <ConfigSection title={i18n.t("webAccess")}>
      {settings.isPending
        ? <p role="status" class="text-sm text-muted-foreground">{i18n.t("loadingConnections")}</p>
        : settings.isError
          ? (
              <div class="space-y-3">
                <p role="alert" class="text-sm text-destructive">{i18n.t("loadWebAccessFailed")}</p>
                <Button
                  variant="secondary"
                  onClick={() => {
                    void settings.refetch()
                  }}
                >
                  {i18n.t("retry")}
                </Button>
              </div>
            )
          : <WebAccessForm settings={settings.data} />}
    </ConfigSection>
  )
}
function WebAccessForm(props: {
  settings: WebAccessSettings
}) {
  const i18n = useI18n()
  const queryClient = useQueryClient()
  const [pendingEnable, setPendingEnable] = createSignal(false)
  const [password, setPassword] = createSignal("")
  const [saved, setSaved] = createSignal(false)
  const action = useAsyncAction(() => i18n.t("saveWebAccessFailed"))
  const disabled = createMemo(() => props.settings.readonly || action.isPending)
  const showPassword = createMemo(() => props.settings.enabled && (props.settings.requirePassword || pendingEnable()))
  const apply = async (update: Partial<WebAccessUpdate>): Promise<void> => {
    const result = await daemonCall<WebAccessSettings>("app.updateWebAccess", {
      enabled: props.settings.enabled,
      lanAccess: props.settings.lanAccess,
      requirePassword: props.settings.requirePassword,
      ...update,
    })
    queryClient.setQueryData(QUERY_KEY, result)
    if (result.port !== props.settings.port)
      return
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
      } else if (result.requirePassword && (update.password || !props.settings.requirePassword)) {
        const response = await daemonFetch("/api/auth")
        const auth = await response.json() as {
          requireToken?: boolean
        }
        if (auth.requireToken)
          location.reload()
      }
    }
  }
  return (
    <form
      class="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        void action.run(() => apply({ requirePassword: true, password: password() }))
      }}
      onChange={() => setSaved(false)}
    >
      <div class="space-y-1.5">
        <label class="flex items-center justify-between gap-4 text-sm" for="web-access-enabled">
          {i18n.t("webAccessEnabled")}
          <Switch
            id="web-access-enabled"
            checked={props.settings.enabled}
            onCheckedChange={(value) => {
              void action.run(() => apply({ enabled: value }))
            }}
            disabled={disabled()}
          />
        </label>
        <p class="text-xs leading-5 text-muted-foreground">{i18n.t("webAccessEnabledDescription")}</p>
      </div>
      {props.settings.enabled && (
        <div class="space-y-4">
          <CopyAddress address={props.settings.localAddress} />
          <div class="space-y-1.5">
            <label class="flex items-center justify-between gap-4 text-sm" for="web-lan-access">
              {i18n.t("lanAccess")}
              <Switch
                id="web-lan-access"
                checked={props.settings.lanAccess}
                onCheckedChange={(value) => {
                  void action.run(() => apply({ lanAccess: value }))
                }}
                disabled={disabled() || props.settings.hostManaged}
              />
            </label>
            <p class="text-xs leading-5 text-muted-foreground">{i18n.t("lanAccessDescription")}</p>
            {props.settings.hostManaged && <p class="text-xs text-muted-foreground">{i18n.t("lanAccessManaged")}</p>}
          </div>
          {props.settings.lanAccess && (
            <div class="space-y-1 text-sm">
              {props.settings.addresses.length
                ? props.settings.addresses.map(address => <CopyAddress address={address} />)
                : <p class="text-muted-foreground">{i18n.t("noLanAddresses")}</p>}
            </div>
          )}
          <label class="flex items-center justify-between gap-4 text-sm" for="web-password-required">
            {i18n.t("webRequirePassword")}
            <Switch
              id="web-password-required"
              checked={showPassword()}
              onCheckedChange={(value) => {
                setSaved(false)
                setPassword("")
                action.resetError()
                if (value && !props.settings.hasPassword) {
                  setPendingEnable(true)
                  return
                }
                if (pendingEnable() && !props.settings.requirePassword) {
                  setPendingEnable(false)
                  return
                }
                void action.run(() => apply({ requirePassword: value }))
              }}
              disabled={disabled()}
            />
          </label>
          {showPassword() && (
            <>
              <div class="space-y-2">
                <label class="block text-sm" for="web-access-password">{props.settings.hasPassword ? i18n.t("webNewPassword") : i18n.t("webPassword")}</label>
                <Input id="web-access-password" type="password" autocomplete="new-password" value={password()} onInput={event => setPassword(event.target.value)} required minlength={8} maxlength={256} disabled={disabled()} />
                <p class="text-xs leading-5 text-muted-foreground">{pendingEnable() ? i18n.t("webPasswordEnableDescription") : i18n.t("webPasswordDescription")}</p>
              </div>
              <div class="flex items-center gap-3">
                <Button type="submit" disabled={disabled() || password().length < 8 || password().length > 256}>
                  {action.isPending ? i18n.t("webSaving") : props.settings.hasPassword ? i18n.t("webChangePassword") : i18n.t("webSetPassword")}
                </Button>
                {saved() && <span role="status" class="text-xs text-muted-foreground">{i18n.t("webPasswordUpdated")}</span>}
              </div>
            </>
          )}
        </div>
      )}
      <WebPortSettings settings={props.settings} disabled={disabled()} onApply={port => action.run(() => apply({ port }))} />
      {action.error && <p role="alert" class="break-words text-sm text-destructive">{action.error}</p>}
    </form>
  )
}
function CopyAddress(props: {
  address: string
}) {
  const i18n = useI18n()
  const [feedback, setFeedback] = createSignal<"copied" | "failed">()
  createEffect(() => [feedback()] as const, ([currentFeedback]) => {
    if (!currentFeedback)
      return
    const timeout = window.setTimeout(setFeedback, 2500, undefined)
    return () => window.clearTimeout(timeout)
  })
  return (
    <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        class="text-primary underline-offset-4 enabled:hover:underline size-auto p-0 max-w-full justify-start text-left font-normal whitespace-normal break-all"
        title={i18n.t("copyWebAddress")}
        aria-label={`${i18n.t("copyWebAddress")}: ${props.address}`}
        onClick={() => {
          setFeedback(undefined)
          void copyText(props.address).then(() => setFeedback("copied"), () => setFeedback("failed"))
        }}
      >
        {props.address}
      </Button>
      <span aria-live="polite" class={feedback() === "failed" ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
        {feedback() === "copied" ? i18n.t("webAddressCopied") : feedback() === "failed" ? i18n.t("copyWebAddressFailed") : null}
      </span>
    </div>
  )
}
function WebPortSettings(props: {
  settings: WebAccessSettings
  disabled: boolean
  onApply: (port: number) => Promise<boolean>
}) {
  const i18n = useI18n()
  const [draft, setDraft] = createSignal<string>()
  const value = createMemo(() => draft() ?? String(props.settings.port))
  const port = createMemo(() => Number(value()))
  const candidate = createMemo(() => isWebPort(port()) && port() !== props.settings.port)
  const key = createMemo(() => `${value()}:${props.settings.port}:${props.settings.lanAccess}:${props.settings.enabled}`)
  const [check, setCheck] = createSignal<{
    key: string
    result?: WebPortCheck
  }>()
  const result = createMemo(() => check()?.key === key() ? check()!.result : undefined)
  const checking = createMemo(() => candidate() && !result() && check()?.key !== key())
  const failed = createMemo(() => check()?.key === key() && !result())
  const canApply = createMemo(() => !props.disabled && !props.settings.portManaged && candidate() && result()?.available === true)
  createEffect(() => [candidate(), props.disabled, key(), port(), props.settings.portManaged] as const, ([currentCandidate, currentDisabled, currentKey, currentPort, currentPortManaged]) => {
    if (!currentCandidate || currentDisabled || currentPortManaged)
      return
    const controller = new AbortController()
    const timeout = window.setTimeout(() => {
      void daemonCall<WebPortCheck>("app.checkWebPort", { port: currentPort }, controller.signal).then((result) => {
        if (!controller.signal.aborted)
          setCheck({ key: currentKey, result })
      }, () => {
        if (!controller.signal.aborted)
          setCheck({ key: currentKey })
      })
    }, 300)
    return () => {
      window.clearTimeout(timeout)
      controller.abort()
    }
  })
  const apply = async (): Promise<void> => {
    if (canApply() && await props.onApply(port()))
      setDraft(undefined)
  }
  return (
    <div class="space-y-1.5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <label for="web-port" class="text-sm">{i18n.t("webPort")}</label>
        <div class="flex items-center gap-2">
          <Input
            id="web-port"
            type="number"
            inputmode="numeric"
            min={1}
            max={65535}
            step={1}
            class="w-24"
            value={value()}
            onInput={(event) => {
              setCheck(undefined)
              setDraft(event.target.value)
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault()
                void apply()
              }
            }}
            disabled={props.disabled || props.settings.portManaged}
          />
          <Button
            type="button"
            variant="secondary"
            disabled={!canApply()}
            onClick={() => {
              void apply()
            }}
          >
            {i18n.t("webApplyPort")}
          </Button>
        </div>
      </div>
      <p class="text-xs leading-5 text-muted-foreground">{props.settings.portManaged ? i18n.t("webPortManaged") : i18n.t("webPortDescription")}</p>
      {candidate() && !props.settings.portManaged && (
        <p role="status" class={result()?.available === false || failed() ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
          {checking() ? i18n.t("webPortChecking") : failed() ? i18n.t("webPortCheckFailed") : result()?.available ? i18n.t("webPortAvailable") : result()?.reason === "inUse" ? i18n.t("webPortInUse") : result()?.reason === "permissionDenied" ? i18n.t("webPortDenied") : i18n.t("webPortUnavailable")}
        </p>
      )}
    </div>
  )
}
