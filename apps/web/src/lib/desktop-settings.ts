import type { QueryClient } from "@tanstack/react-query"
import type { DesktopSettings } from "./mygo.gen"
import { queryOptions } from "@tanstack/react-query"
import { Desktop, events } from "./mygo.gen"

const queryKey = ["desktop-settings"] as const

function latest(current: DesktopSettings | undefined, next: DesktopSettings): DesktopSettings {
  return current && current.revision > next.revision ? current : next
}

export function desktopSettingsQuery(client: QueryClient) {
  return queryOptions({
    queryKey,
    queryFn: async () => {
      const next = await Desktop.getSettings()
      return latest(client.getQueryData<DesktopSettings>(queryKey), next)
    },
    retry: false,
    staleTime: Infinity,
  })
}

export function subscribeToDesktopSettings(client: QueryClient): () => void {
  return events.desktopSettingsChanged.on((next) => {
    client.setQueryData<DesktopSettings>(queryKey, current => latest(current, next))
  })
}
