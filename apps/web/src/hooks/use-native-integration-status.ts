import type { InsightCatalogEntry, NativeIntegrationStatus } from "@newsnext/sdk/models"
import type { UseQueryResult } from "@tanstack/react-query"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect } from "react"
import { useBackgroundEvent } from "@/hooks/use-background-event"
import { actions } from "@/lib/actions"
import { daemonEvents } from "@/lib/daemon"

export const NATIVE_INTEGRATION_STATUS_QUERY_KEY = ["native-integration-status"] as const
export const INSIGHT_CATALOG_QUERY_KEY = ["insight-catalog"] as const

function useStatusChangedInvalidation(queryKey: readonly string[], enabled: boolean): void {
  const queryClient = useQueryClient()
  useBackgroundEvent("nativeIntegration.statusChanged", () => {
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

export function useNativeIntegrationStatus(enabled = true): UseQueryResult<NativeIntegrationStatus> {
  useStatusChangedInvalidation(NATIVE_INTEGRATION_STATUS_QUERY_KEY, enabled)
  const queryClient = useQueryClient()
  useEffect(() => {
    if (!enabled) return
    const disconnected = () => {
      void queryClient.cancelQueries({ queryKey: NATIVE_INTEGRATION_STATUS_QUERY_KEY })
      queryClient.setQueryData<NativeIntegrationStatus>(NATIVE_INTEGRATION_STATUS_QUERY_KEY, previous => previous ? { ...previous, ready: false, state: "serviceNotRunning" } : undefined)
    }
    daemonEvents.addEventListener("disconnected", disconnected)
    return () => daemonEvents.removeEventListener("disconnected", disconnected)
  }, [enabled, queryClient])
  return useQuery({
    queryKey: NATIVE_INTEGRATION_STATUS_QUERY_KEY,
    queryFn: () => actions.nativeIntegration.getStatus(),
    enabled,
  })
}

export function useInsightCatalog(enabled = true): UseQueryResult<InsightCatalogEntry[]> {
  useStatusChangedInvalidation(INSIGHT_CATALOG_QUERY_KEY, enabled)
  return useQuery({
    queryKey: INSIGHT_CATALOG_QUERY_KEY,
    queryFn: () => actions.nativeIntegration.getInsights(),
    enabled,
  })
}
