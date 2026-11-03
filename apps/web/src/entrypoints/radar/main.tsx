import { QueryClient } from "@tanstack/solid-query"
import { onSettled } from "solid-js"
import { AppProvider } from "@/components/app-provider"
import { RadarWindow } from "@/components/radar/radar-window"
import { radarSuggestionsQuery } from "@/hooks/use-radar-suggestions"
import { setDaemonBackend, setDaemonToken } from "@/lib/daemon"
import { initializeMotionPreferences } from "@/lib/motion-preferences"
import { configureRadarWindow, openRadarHome } from "@/lib/radar/window"
import { renderPersistentSolidRoot } from "@/lib/solid-root"
import { initializeDaemonState } from "@/store/daemon-state"

export async function mountRadarWindow(options: { backend: string, token: string, openApp: (href: string) => Promise<void>, close: () => Promise<void> }): Promise<boolean> {
  configureRadarWindow(options)
  setDaemonBackend(options.backend)
  setDaemonToken(options.token)
  initializeMotionPreferences()
  await initializeDaemonState()
  const queryClient = new QueryClient()
  const suggestions = await queryClient.fetchQuery(radarSuggestionsQuery).catch(() => undefined)
  if (suggestions?.length === 0) {
    await openRadarHome()
    return false
  }
  const rootElement = document.getElementById("root")!
  await new Promise<void>((resolve) => {
    renderPersistentSolidRoot(rootElement, () => {
      onSettled(resolve)
      return <AppProvider queryClient={queryClient}><RadarWindow /></AppProvider>
    })
  })
  return true
}
