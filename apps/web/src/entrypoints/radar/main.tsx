import { QueryClient } from "@tanstack/solid-query"
import { onSettled } from "solid-js"
import { AppProvider } from "@/components/app-provider"
import { RadarWindow } from "@/components/radar/radar-window"
import { setDaemonBackend, setDaemonToken } from "@/lib/daemon"
import { initializeMotionPreferences } from "@/lib/motion-preferences"
import { configureRadarWindow } from "@/lib/radar/window"
import { renderPersistentSolidRoot } from "@/lib/solid-root"
import { initializeDaemonState } from "@/store/daemon-state"

const queryClient = new QueryClient()
function App() {
  return (
    <AppProvider queryClient={queryClient}>
      <RadarWindow />
    </AppProvider>
  )
}
export async function mountRadarWindow(options: { backend: string, token: string, openApp: (href: string) => Promise<void>, close: () => Promise<void> }): Promise<void> {
  configureRadarWindow(options)
  setDaemonBackend(options.backend)
  setDaemonToken(options.token)
  initializeMotionPreferences()
  await initializeDaemonState()
  const rootElement = document.getElementById("root")!
  await new Promise<void>((resolve) => {
    renderPersistentSolidRoot(rootElement, () => {
      onSettled(resolve)
      return <App />
    })
  })
}
