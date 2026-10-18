import { Button } from "@newsnext/ui/components/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@newsnext/ui/components/select"
import { useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useBrowserConnection } from "@/hooks/use-browser-connection"
import { useI18n } from "@/hooks/use-i18n"
import { actions } from "@/lib/actions"
import { getDaemonBackend } from "@/lib/daemon"
import { isDesktop } from "@/lib/desktop"
import { getWorkerRecovery } from "@/lib/source/worker-recovery"

export function SourceWorkerRecovery({ cardId, workerId }: { cardId: string, workerId: string }) {
  const { t } = useI18n()
  const desktop = isDesktop()
  const connection = useBrowserConnection(!desktop)
  const queryClient = useQueryClient()
  const [selectedWorkerId, setSelectedWorkerId] = useState<string>()
  const { error, isPending, run } = useAsyncAction(t("takeoverSourceFailed"))
  const recovery = getWorkerRecovery(desktop, workerId, connection.data)
  const workers = recovery.kind === "browser" ? recovery.workers : []
  const target = workers.find(worker => worker.id === selectedWorkerId) ?? (workers.length === 1 ? workers[0] : undefined)

  if (recovery.kind === "external-browser") {
    return (
      <Button type="button" variant="outline" tone="theme" size="sm" onClick={() => window.open(getDaemonBackend(), "_blank")}>
        {t("openBrowserForTakeover")}
      </Button>
    )
  }

  if (recovery.kind === "retry") {
    return (
      <Button type="button" variant="outline" tone="theme" size="sm" onClick={() => void queryClient.invalidateQueries({ queryKey: ["card", cardId], exact: true })}>
        {t("retry")}
      </Button>
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {workers.length > 1 && (
          <Select value={selectedWorkerId ?? null} onValueChange={value => setSelectedWorkerId(value ?? undefined)}>
            <SelectTrigger size="sm" aria-label={t("chooseTakeoverBrowser")} disabled={isPending} className="max-w-full">
              <SelectValue placeholder={t("chooseTakeoverBrowser")}>
                {target ? `${target.browser} · ${target.id.slice(0, 8)}` : undefined}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {workers.map(worker => (
                <SelectItem key={worker.id} value={worker.id}>
                  {`${worker.browser} · ${worker.id.slice(0, 8)}`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Button
          type="button"
          variant="outline"
          tone="theme"
          size="sm"
          disabled={!target || isPending}
          onClick={() => {
            if (!target) return
            void run(async () => {
              await actions.liveCard.takeover({ cardId, expectedWorkerId: workerId, workerId: target.id })
              await queryClient.invalidateQueries({ queryKey: ["card", cardId], exact: true })
            })
          }}
        >
          {isPending ? t("takingOverSource") : target ? t("takeoverWithBrowser", { browser: target.browser }) : t("takeoverSource")}
        </Button>
      </div>
      <p className="text-xs leading-5 text-muted-foreground">
        {connection.isPending
          ? t("loadingConnections")
          : connection.isError
            ? t("loadConnectionsFailed")
            : workers.length ? t("takeoverBrowserSession") : t("connectBrowserForTakeover")}
      </p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
