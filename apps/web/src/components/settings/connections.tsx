import type { BrowserConnection, BrowserConnectionsStatus } from "@newsnext/sdk/models"
import type { JSX } from "@solidjs/web"
import { Button } from "@newsnext/ui/components/button"
import { Select, SelectContent, SelectTrigger, SelectValue } from "@newsnext/ui/components/select"
import { useQueryClient } from "@tanstack/solid-query"
import { createMemo } from "solid-js"
import { ConfigSection } from "@/components/common/config-section"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useBrowserConnection } from "@/hooks/use-browser-connection"
import { useCurrentBrowser } from "@/hooks/use-current-browser"
import { useI18n } from "@/hooks/use-i18n"
import { daemonCall, getDaemonBackend, selectDaemonBackend } from "@/lib/daemon"
import { isDesktop } from "@/lib/desktop/index"
import { WebAccessSettingsSection } from "./web-access"

export function ConnectionsSettings(props: {
  children?: JSX.Element
}) {
  const i18n = useI18n()
  const connection = useBrowserConnection()
  const queryClient = useQueryClient()
  const selection = useAsyncAction(() => i18n.t("selectBrowserFailed"))
  const status = createMemo(() => connection.data)
  const connectedIds = createMemo(() => status()?.browsers.filter(browser => browser.connected).map(browser => browser.id) ?? [])
  const currentBrowser = useCurrentBrowser(connectedIds)
  const selected = createMemo(() => status()?.browsers.find(browser => browser.id === status().selectedBrowserId))
  function BrowserName(props: { browser: BrowserConnection }) {
    return (
      <span class="flex min-w-0 flex-1 items-center gap-2">
        <span class="truncate capitalize">{props.browser.browser}</span>
        {status()?.browsers.some(browser => browser.id !== props.browser.id && browser.browser === props.browser.browser) && (
          <span class="shrink-0 text-xs text-muted-foreground">{props.browser.id.slice(0, 8)}</span>
        )}
      </span>
    )
  }
  return (
    <div class="space-y-6">
      {!isDesktop() && (
        <ConfigSection title={i18n.t("backendAddress")}>
          <div class="flex flex-wrap items-center justify-between gap-3">
            <p class="min-w-0 break-all text-sm text-muted-foreground">{getDaemonBackend()}</p>
            <Button variant="secondary" onClick={selectDaemonBackend}>{i18n.t("backendSwitch")}</Button>
          </div>
        </ConfigSection>
      )}
      <WebAccessSettingsSection />
      <ConfigSection title={i18n.t("browsers")}>
        {connection.isPending
          ? <p role="status" class="text-sm text-muted-foreground">{i18n.t("loadingConnections")}</p>
          : connection.isError || !status()
            ? (
                <div class="space-y-3">
                  <p role="alert" class="text-sm text-muted-foreground">{i18n.t("loadConnectionsFailed")}</p>
                  <Button variant="secondary" onClick={() => void connection.refetch()}>{i18n.t("retry")}</Button>
                </div>
              )
            : (
                <div class="space-y-3">
                  {connectedIds().length > 1
                    ? (
                        <Select
                          alignItemWithTrigger={false}
                          value={status().selectedBrowserId}
                          onValueChange={(browserId) => {
                            if (!browserId || browserId === status().selectedBrowserId)
                              return
                            void selection.run(async () => {
                              const result = await daemonCall<BrowserConnectionsStatus>("app.selectBrowser", { browserId })
                              queryClient.setQueryData(["app-connection"], result)
                            })
                          }}
                          options={status().browsers.map(browser => ({
                            value: browser.id,
                            textValue: `${browser.browser} · ${browser.id.slice(0, 8)}`,
                            title: `${browser.browser} · ${browser.id}`,
                            label: (
                              <span class="flex min-w-0 flex-1 items-center gap-3">
                                <BrowserName browser={browser} />
                                {browser.id === currentBrowser.data && <span class="shrink-0 text-xs text-muted-foreground">{i18n.t("currentBrowser")}</span>}
                                {!browser.connected && <span class="shrink-0 text-xs text-muted-foreground">{i18n.t("browserDisconnected")}</span>}
                              </span>
                            ),
                            disabled: !browser.connected,
                          }))}
                        >
                          <SelectTrigger aria-label={i18n.t("usingBrowser")} class="w-full min-w-0 rounded-xl" disabled={status().readonly || selection.isPending}>
                            <SelectValue placeholder={i18n.t("chooseBrowser")} class="min-w-0">
                              {selected() && <BrowserName browser={selected()!} />}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectContent class="max-h-72" />
                        </Select>
                      )
                    : selected()
                      ? (
                          <p class="flex min-w-0 items-center gap-3 text-sm">
                            <BrowserName browser={selected()!} />
                            {selected()!.id === currentBrowser.data && <span class="shrink-0 text-xs text-muted-foreground">{i18n.t("currentBrowser")}</span>}
                          </p>
                        )
                      : null}
                  {selected() && !selected()!.connected && <p class="text-xs text-muted-foreground">{i18n.t("browserDisconnected")}</p>}
                  {!status().browsers.length && <p class="text-sm text-muted-foreground">{i18n.t("noConnectedBrowsers")}</p>}
                  {selection.error && <p role="alert" class="text-xs text-destructive">{selection.error}</p>}
                </div>
              )}
      </ConfigSection>
      {props.children}
    </div>
  )
}
