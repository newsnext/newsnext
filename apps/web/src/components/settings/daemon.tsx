import { Button } from "@newsnext/ui/components/button"
import { Select, SelectContent, SelectItem, SelectTrigger } from "@newsnext/ui/components/select"
import { useEffect, useState } from "react"
import { ConfigSection } from "@/components/common/config-section"
import { useI18n } from "@/hooks/use-i18n"
import { daemonCall, getDaemonBackend, selectDaemonBackend } from "@/lib/daemon"
import { isDesktop } from "@/lib/desktop"

interface Connection {
  workers: {
    id: string
    browser: string
  }[]
  fetchEnvironment: "browser" | "bun"
}
export function DaemonSettings() {
  const { t } = useI18n()
  const [status, setStatus] = useState<Connection>()
  const [error, setError] = useState("")
  useEffect(() => {
    void daemonCall<Connection>("app.connection").then(setStatus).catch(error => setError(String(error)))
  }, [])
  const changeEnvironment = (value: "browser" | "bun" | null): void => {
    if (!value)
      return
    void daemonCall("app.environment", { fetchEnvironment: value }).then(() => setStatus(current => current ? { ...current, fetchEnvironment: value } : current)).catch(error => setError(String(error)))
  }
  return (
    <div className="space-y-4">
      <ConfigSection title={t("backendAddress")} surfaceClassName="gap-3 p-4">
        <p className="break-all text-sm text-muted-foreground">{getDaemonBackend()}</p>
        {!isDesktop() && <Button variant="outline" onClick={selectDaemonBackend}>{t("backendSwitch")}</Button>}
      </ConfigSection>
      <ConfigSection title="NewsNext" surfaceClassName="gap-3 p-4">
        <p className="text-sm text-muted-foreground">
          {status?.workers.length ?? 0}
          {" "}
          browser workers connected.
        </p>
        {status?.workers.map(worker => <p key={worker.id} className="text-sm font-medium">{worker.browser}</p>)}
      </ConfigSection>
      <ConfigSection title="Source fetch environment" description={t("browserFetchPermissionsDescription")} surfaceClassName="p-4">
        <Select value={status?.fetchEnvironment ?? "browser"} onValueChange={changeEnvironment}>
          <SelectTrigger className="w-full" aria-label="Source fetch environment">
            <span className="flex-1 text-left">{status?.fetchEnvironment === "bun" ? "Daemon (anonymous)" : "Browser session"}</span>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="browser">Browser session</SelectItem>
            <SelectItem value="bun">Daemon (anonymous)</SelectItem>
          </SelectContent>
        </Select>
      </ConfigSection>
      {error && <p role="alert" className="px-2.5 text-sm text-destructive">{error}</p>}
    </div>
  )
}
