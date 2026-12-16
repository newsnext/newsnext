import type { ApplicationState } from "@newsnext/application/transport"
import type { RadarRequest } from "@/lib/radar/launch"
import { QueryClient } from "@tanstack/solid-query"
import { createBrowserHistory, createRouter, RouterProvider } from "@tanstack/solid-router"
import { AppProvider } from "@/components/app-provider"
import { initializeMotionPreferences } from "@/lib/motion-preferences"
import { renderPersistentSolidRoot } from "@/lib/solid-root"
import { daemonState, initializeDaemonState } from "@/store/daemon-state"
import { routeTree } from "./routes"

export async function renderApp(radar?: RadarRequest, initialState?: ApplicationState): Promise<void> {
  initializeMotionPreferences()
  // Board views restore scroll after their content mounts, including Layer-only changes.
  window.history.scrollRestoration = "manual"
  if (initialState) daemonState.receive(initialState)
  await initializeDaemonState()
  const queryClient = new QueryClient()
  const router = createRouter({
    routeTree,
    history: createBrowserHistory(),
    context: { queryClient, radar },
  })
  const rootElement = document.getElementById("root")!
  renderPersistentSolidRoot(rootElement, () => (
    <AppProvider queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProvider>
  ))
}
