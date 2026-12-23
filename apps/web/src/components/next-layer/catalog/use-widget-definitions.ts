import type { DaemonStatus } from "@newsnext/sdk/models"
import type { LocalWidgetManifest } from "./widget-manifest"
import { useQueryClient } from "@tanstack/solid-query"
import { createMemo } from "solid-js"
import { useDaemonEvent } from "@/hooks/use-daemon-event"
import { useI18n } from "@/hooks/use-i18n"
import { actions } from "@/lib/actions"
import { displayQuery } from "@/lib/display-query"
import { parseWidgetCatalog } from "./widget-manifest"

const statusKey = ["daemon-status"] as const
const catalogKey = ["widget-catalog"] as const

export function useWidgetDefinitions() {
  const i18n = useI18n()
  const client = useQueryClient()
  const status = displayQuery(() => ({
    queryKey: statusKey,
    queryFn: ({ signal }) => actions.daemon.getStatus(undefined, { signal }),
  }))
  const entries = displayQuery(() => ({
    queryKey: catalogKey,
    queryFn: ({ signal }) => actions.daemon.getWidgets(undefined, { signal }),
  }))
  useDaemonEvent("daemon.statusChanged", () => {
    void client.invalidateQueries({ queryKey: statusKey })
    void client.invalidateQueries({ queryKey: catalogKey })
  })
  useDaemonEvent("disconnected", () => {
    void client.cancelQueries({ queryKey: statusKey })
    // Cancellation can leave the first status pending without a cached result.
    client.setQueryData<DaemonStatus>(statusKey, previous => ({ capabilities: [], ...previous, ready: false, state: "serviceNotRunning" }))
  })

  const catalog = createMemo<{ widgets: LocalWidgetManifest[], error?: string }>((previous) => {
    const data = entries.data
    const origin = status.data?.widgetServerOrigin
    const widgets = previous?.widgets ?? []
    if (data === undefined || !origin) return { widgets }
    try {
      return { widgets: parseWidgetCatalog(data, origin) }
    } catch (cause) {
      return { widgets, error: cause instanceof Error ? cause.message : "Invalid Widget catalog" }
    }
  })
  const connected = () => status.data?.state === "connected" && !!status.data.widgetServerOrigin
  return {
    get widgets() {
      return catalog().widgets
    },
    get isLoading() {
      // Before subscription, cold queries are pending but not yet fetching.
      // Reporting an empty layer then would start the entrance without its slots.
      return (status.isPending && !status.isPaused) || (entries.isPending && !entries.isPaused)
    },
    get connected() {
      return connected()
    },
    get error() {
      const error = entries.error?.message ?? status.error?.message ?? catalog().error
      if (error) return i18n.t("loadWidgetsFailed", { error })
      return connected() ? undefined : i18n.t("serviceNotRunning")
    },
    refetch: () => Promise.all([status.refetch(), entries.refetch()]),
  }
}
