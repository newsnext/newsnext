import { Button } from "@newsnext/ui/components/button"
import { useQuery } from "@tanstack/react-query"
import { useEffect } from "react"
import { ConfigSection } from "@/components/common/config-section"
import { useDaemonEvent } from "@/hooks/use-daemon-event"
import { useI18n } from "@/hooks/use-i18n"
import { daemonCall, daemonEvents, getDaemonBackend, selectDaemonBackend } from "@/lib/daemon"
import { isDesktop } from "@/lib/desktop"
import { WebAccessSettingsSection } from "./web-access"

interface Connection {
  workers: {
    id: string
    browser: string
  }[]
}

export function DaemonSettings() {
  const { t } = useI18n()
  const connection = useQuery({
    queryKey: ["app-connection"],
    queryFn: ({ signal }) => daemonCall<Connection>("app.connection", {}, signal),
    retry: false,
  })
  const { refetch } = connection
  useDaemonEvent("daemon.statusChanged", () => {
    void refetch()
  })
  useEffect(() => {
    const refresh = () => {
      void refetch()
    }
    daemonEvents.addEventListener("reconnected", refresh)
    daemonEvents.addEventListener("disconnected", refresh)
    return () => {
      daemonEvents.removeEventListener("reconnected", refresh)
      daemonEvents.removeEventListener("disconnected", refresh)
    }
  }, [refetch])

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
      <ConfigSection title={t("connectedBrowsers")}>
        {connection.isPending
          ? <p role="status" className="text-sm text-muted-foreground">{t("loadingConnections")}</p>
          : connection.isError
            ? (
                <div className="space-y-3">
                  <p role="alert" className="break-words text-sm text-destructive">{t("loadConnectionsFailed")}</p>
                  <Button
                    variant="outline"
                    onClick={() => {
                      void refetch()
                    }}
                    disabled={connection.isFetching}
                  >
                    {t("retry")}
                  </Button>
                </div>
              )
            : connection.data.workers.length
              ? (
                  <ul className="space-y-3">
                    {connection.data.workers.map(worker => (
                      <li key={worker.id} className="flex min-w-0 items-center justify-between gap-3 text-sm">
                        <span className="truncate font-medium">{worker.browser}</span>
                        <span className="shrink-0 text-muted-foreground">{t("browserConnected")}</span>
                      </li>
                    ))}
                  </ul>
                )
              : <p className="text-sm text-muted-foreground">{t("noConnectedBrowsers")}</p>}
      </ConfigSection>
    </div>
  )
}
