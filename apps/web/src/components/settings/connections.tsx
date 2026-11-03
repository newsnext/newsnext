import type { BrowserConnectionsStatus } from "@newsnext/sdk/models"
import type { JSX } from "@solidjs/web"
import { Button } from "@newsnext/ui/components/button"
import { Select, SelectContent, SelectTrigger, SelectValue } from "@newsnext/ui/components/select"
import { useQueryClient } from "@tanstack/solid-query"
import { createMemo } from "solid-js"
import { ConfigSection } from "@/components/common/config-section"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useBrowserConnection } from "@/hooks/use-browser-connection"
import { useI18n } from "@/hooks/use-i18n"
import { daemonCall, getDaemonBackend, selectDaemonBackend } from "@/lib/daemon"
import { isDesktop } from "@/lib/desktop"
import { WebAccessSettingsSection } from "./web-access"

export function ConnectionsSettings(props: {
  children?: JSX.Element
}) {
  const i18n = useI18n()
  const connection = useBrowserConnection()
  const queryClient = useQueryClient()
  const selection = useAsyncAction(() => i18n.t("selectBrowserFailed"))
  const status = createMemo(() => connection.data)
  const connected = createMemo(() => status()?.browsers.filter(browser => browser.connected) ?? [])
  const selected = createMemo(() => status()?.browsers.find(browser => browser.id === status().selectedBrowserId))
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
                  {connected().length > 1 && <label class="block text-sm font-medium" for="selected-browser">{i18n.t("usingBrowser")}</label>}
                  {connected().length > 1
                    ? (
                        <Select
                          value={status().selectedBrowserId}
                          onValueChange={(browserId) => {
                            if (!browserId || browserId === status().selectedBrowserId)
                              return
                            void selection.run(async () => {
                              const result = await daemonCall<BrowserConnectionsStatus>("app.selectBrowser", { browserId })
                              queryClient.setQueryData(["app-connection"], result)
                            })
                          }}
                          options={status().browsers.map(browser => ({ value: browser.id, label: `${browser.browser} · ${browser.id.slice(0, 8)} · ${i18n.t(browser.connected ? "browserConnected" : "browserDisconnected")}`, disabled: !browser.connected }))}
                        >
                          <SelectTrigger id="selected-browser" disabled={status().readonly || selection.isPending}>
                            <SelectValue placeholder={i18n.t("chooseBrowser")}>{selected() ? `${selected()!.browser} · ${selected()!.id.slice(0, 8)}` : undefined}</SelectValue>
                          </SelectTrigger>
                          <SelectContent />
                        </Select>
                      )
                    : selected()
                      ? (
                          <p class="text-sm font-medium">
                            {selected()!.browser}
                            {" "}
                            ·
                            {" "}
                            {selected()!.id.slice(0, 8)}
                          </p>
                        )
                      : null}
                  {selected() && <p class="text-xs text-muted-foreground">{i18n.t(selected()!.connected ? "browserConnected" : "browserDisconnected")}</p>}
                  {!status().browsers.length && <p class="text-sm text-muted-foreground">{i18n.t("noConnectedBrowsers")}</p>}
                  {selection.error && <p role="alert" class="text-xs text-destructive">{selection.error}</p>}
                </div>
              )}
      </ConfigSection>
      {props.children}
    </div>
  )
}
