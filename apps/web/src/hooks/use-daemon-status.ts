import type { DaemonStatus, InsightCatalogEntry } from "@newsnext/sdk/models"
import type { QueryObserverResult } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import { createEffect } from "solid-js"
import { useDaemonEvent } from "@/hooks/use-daemon-event"
import { actions } from "@/lib/actions"
import { daemonEvents } from "@/lib/daemon"
import { displayQuery } from "@/lib/display-query"

export const DAEMON_STATUS_QUERY_KEY = ["daemon-status"] as const
export const INSIGHT_CATALOG_QUERY_KEY = ["insight-catalog"] as const
function useStatusChangedInvalidation(queryKey: readonly string[], enabled: Accessor<boolean>): void {
  const queryClient = useQueryClient()
  useDaemonEvent("daemon.statusChanged", () => {
    void queryClient.invalidateQueries({ queryKey })
  }, () => enabled())
}
export function useDaemonStatus(enabled: Accessor<boolean> = () => true): QueryObserverResult<DaemonStatus> {
  useStatusChangedInvalidation(DAEMON_STATUS_QUERY_KEY, () => enabled())
  const queryClient = useQueryClient()
  createEffect(() => [enabled(), queryClient] as const, ([currentEnabled, currentQueryClient]) => {
    if (!currentEnabled)
      return
    const disconnected = () => {
      void currentQueryClient.cancelQueries({ queryKey: DAEMON_STATUS_QUERY_KEY })
      currentQueryClient.setQueryData<DaemonStatus>(DAEMON_STATUS_QUERY_KEY, previous => previous ? { ...previous, ready: false, state: "serviceNotRunning" } : undefined)
    }
    daemonEvents.addEventListener("disconnected", disconnected)
    return () => daemonEvents.removeEventListener("disconnected", disconnected)
  })
  return displayQuery(() => ({
    queryKey: DAEMON_STATUS_QUERY_KEY,
    queryFn: ({ signal }) => actions.daemon.getStatus(undefined, { signal }),
    enabled: enabled(),
  }))
}
export function useInsightCatalog(enabled: Accessor<boolean> = () => true): QueryObserverResult<InsightCatalogEntry[]> {
  useStatusChangedInvalidation(INSIGHT_CATALOG_QUERY_KEY, () => enabled())
  return displayQuery(() => ({
    queryKey: INSIGHT_CATALOG_QUERY_KEY,
    queryFn: ({ signal }) => actions.daemon.getInsights(undefined, { signal }),
    enabled: enabled(),
  }))
}
