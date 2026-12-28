import type { LocalWidgetManifest } from "./widget-manifest"
import { useQueryClient } from "@tanstack/solid-query"
import { useDaemonEvent } from "@/hooks/use-daemon-event"
import { useI18n } from "@/hooks/use-i18n"
import { actions } from "@/lib/actions"
import { getDaemonBackend } from "@/lib/daemon"
import { displayQuery } from "@/lib/display-query"
import { parseWidgetCatalog } from "./widget-manifest"

const catalogKey = ["widget-catalog"] as const
interface WidgetCatalog {
  widgets: LocalWidgetManifest[]
  connected: boolean
}

export function useWidgetDefinitions() {
  const i18n = useI18n()
  const client = useQueryClient()
  const catalog = displayQuery(() => ({
    queryKey: catalogKey,
    queryFn: async ({ signal }): Promise<WidgetCatalog> => {
      const origin = getDaemonBackend()
      const entries = await actions.daemon.getWidgets(undefined, { signal })
      return { widgets: parseWidgetCatalog(entries, origin), connected: true }
    },
  }))
  useDaemonEvent("daemon.statusChanged", () => {
    void client.invalidateQueries({ queryKey: catalogKey })
  })
  useDaemonEvent("disconnected", () => {
    void client.cancelQueries({ queryKey: catalogKey })
    // Settle a cold query and keep existing views mounted until a valid catalog arrives.
    client.setQueryData<WidgetCatalog>(catalogKey, previous => ({ widgets: previous?.widgets ?? [], connected: false }))
  })

  return {
    get widgets() {
      return catalog.data?.widgets ?? []
    },
    get isLoading() {
      return catalog.isPending && !catalog.isPaused
    },
    get connected() {
      return catalog.data?.connected ?? false
    },
    get error() {
      if (catalog.error) return i18n.t("loadWidgetsFailed", { error: catalog.error.message })
      return catalog.data?.connected ? undefined : i18n.t("serviceNotRunning")
    },
    refetch: () => catalog.refetch(),
  }
}
