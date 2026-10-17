import type { DaemonStatus, InsightCatalogEntry } from "@newsnext/sdk/models"
import type { UseQueryResult } from "@tanstack/react-query"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect } from "react"
import { useDaemonEvent } from "@/hooks/use-daemon-event"
import { actions } from "@/lib/actions"
import { daemonEvents } from "@/lib/daemon"

export const DAEMON_STATUS_QUERY_KEY = ["daemon-status"] as const
export const INSIGHT_CATALOG_QUERY_KEY = ["insight-catalog"] as const

function useStatusChangedInvalidation(queryKey: readonly string[], enabled: boolean): void {
  const queryClient = useQueryClient()
  useDaemonEvent("daemon.statusChanged", () => {
    void queryClient.invalidateQueries({ queryKey })
  }, enabled)
  useEffect(() => {
    if (!enabled) return
    const reconnected = () => {
      void queryClient.invalidateQueries({ queryKey })
    }
    daemonEvents.addEventListener("reconnected", reconnected)
    return () => daemonEvents.removeEventListener("reconnected", reconnected)
  }, [enabled, queryClient, queryKey])
}

export function useDaemonStatus(enabled = true): UseQueryResult<DaemonStatus> {
  useStatusChangedInvalidation(DAEMON_STATUS_QUERY_KEY, enabled)
  const queryClient = useQueryClient()
  useEffect(() => {
    if (!enabled) return
    const disconnected = () => {
      void queryClient.cancelQueries({ queryKey: DAEMON_STATUS_QUERY_KEY })
      queryClient.setQueryData<DaemonStatus>(DAEMON_STATUS_QUERY_KEY, previous => previous ? { ...previous, ready: false, state: "serviceNotRunning" } : undefined)
    }
    daemonEvents.addEventListener("disconnected", disconnected)
    return () => daemonEvents.removeEventListener("disconnected", disconnected)
  }, [enabled, queryClient])
  return useQuery({
    queryKey: DAEMON_STATUS_QUERY_KEY,
    queryFn: () => actions.daemon.getStatus(),
    enabled,
  })
}

export function useInsightCatalog(enabled = true): UseQueryResult<InsightCatalogEntry[]> {
  useStatusChangedInvalidation(INSIGHT_CATALOG_QUERY_KEY, enabled)
  return useQuery({
    queryKey: INSIGHT_CATALOG_QUERY_KEY,
    queryFn: () => actions.daemon.getInsights(),
    enabled,
  })
}
