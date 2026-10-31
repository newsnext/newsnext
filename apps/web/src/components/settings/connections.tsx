import type { BrowserConnectionsStatus } from "@newsnext/sdk/models"
import type { ReactNode } from "react"
import { Button } from "@newsnext/ui/components/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@newsnext/ui/components/select"
import { useQueryClient } from "@tanstack/react-query"
import { ConfigSection } from "@/components/common/config-section"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useBrowserConnection } from "@/hooks/use-browser-connection"
import { useI18n } from "@/hooks/use-i18n"
import { daemonCall, getDaemonBackend, selectDaemonBackend } from "@/lib/daemon"
import { isDesktop } from "@/lib/desktop"
import { WebAccessSettingsSection } from "./web-access"

export function ConnectionsSettings({ children }: { children?: ReactNode }) {
  const { t } = useI18n()
  const connection = useBrowserConnection()
  const queryClient = useQueryClient()
  const selection = useAsyncAction(t("selectBrowserFailed"))
  const { refetch } = connection
  const status = connection.data
  const connected = status?.browsers.filter(browser => browser.connected) ?? []
  const selected = status?.browsers.find(browser => browser.id === status.selectedBrowserId)
  return (
    <div className="space-y-6">
      {!isDesktop() && (
        <ConfigSection title={t("backendAddress")}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 break-all text-sm text-muted-foreground">{getDaemonBackend()}</p>
            <Button variant="outline" onClick={selectDaemonBackend}>{t("backendSwitch")}</Button>
          </div>
        </ConfigSection>
      )}
      <WebAccessSettingsSection />
      <ConfigSection title={t("browsers")}>
        {connection.isPending
          ? <p role="status" className="text-sm text-muted-foreground">{t("loadingConnections")}</p>
          : connection.isError || !status
            ? (
                <div className="space-y-3">
                  <p role="alert" className="text-sm text-muted-foreground">{t("loadConnectionsFailed")}</p>
                  <Button variant="outline" onClick={() => void refetch()}>{t("retry")}</Button>
                </div>
              )
            : (
                <div className="space-y-3">
                  {connected.length > 1 && <label className="block text-sm font-medium" htmlFor="selected-browser">{t("usingBrowser")}</label>}
                  {connected.length > 1
                    ? (
                        <Select
                          value={status.selectedBrowserId}
                          onValueChange={(browserId) => {
                            if (!browserId || browserId === status.selectedBrowserId) return
                            void selection.run(async () => {
                              const result = await daemonCall<BrowserConnectionsStatus>("app.selectBrowser", { browserId })
                              queryClient.setQueryData(["app-connection"], result)
                            })
                          }}
                        >
                          <SelectTrigger id="selected-browser" disabled={status.readonly || selection.isPending}>
                            <SelectValue placeholder={t("chooseBrowser")}>{selected ? `${selected.browser} · ${selected.id.slice(0, 8)}` : undefined}</SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            {status.browsers.map(browser => (
                              <SelectItem key={browser.id} value={browser.id} disabled={!browser.connected}>
                                {`${browser.browser} · ${browser.id.slice(0, 8)} · ${t(browser.connected ? "browserConnected" : "browserDisconnected")}`}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )
                    : selected
                      ? (
                          <p className="text-sm font-medium">
                            {selected.browser}
                            {" "}
                            ·
                            {" "}
                            {selected.id.slice(0, 8)}
                          </p>
                        )
                      : null}
                  {selected && <p className="text-xs text-muted-foreground">{t(selected.connected ? "browserConnected" : "browserDisconnected")}</p>}
                  {!status.browsers.length && <p className="text-sm text-muted-foreground">{t("noConnectedBrowsers")}</p>}
                  {selection.error && <p role="alert" className="text-xs text-destructive">{selection.error}</p>}
                </div>
              )}
      </ConfigSection>
      {children}
    </div>
  )
}
