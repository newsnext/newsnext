import { QueryClient } from "@tanstack/solid-query"
import { createBrowserHistory, createHashHistory, createRouter, RouterProvider } from "@tanstack/solid-router"
import { onCleanup } from "solid-js"
import { AppProvider } from "@/components/app-provider"
import { isDesktop } from "@/lib/desktop/index"
import { subscribeToDesktopRoutes } from "@/lib/desktop/route-requests"
import { renderPersistentSolidRoot } from "@/lib/solid-root"
import { initializeDaemonState } from "@/store/daemon-state"
import { routeTree } from "./routes"

const queryClient = new QueryClient()
const browserHistory = isDesktop() ? createHashHistory() : createBrowserHistory()
// Board views restore scroll after their content mounts, including Layer-only changes.
window.history.scrollRestoration = "manual"
const router = createRouter({
  routeTree,
  history: browserHistory,
  context: {
    queryClient,
  },
})
function App() {
  return (
    <AppProvider queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProvider>
  )
}
export async function renderApp(): Promise<void> {
  await initializeDaemonState()
  const unsubscribe = await subscribeToDesktopRoutes(href => router.navigate({ href }))
  const rootElement = document.getElementById("root")!
  renderPersistentSolidRoot(rootElement, () => {
    onCleanup(unsubscribe)
    return <App />
  })
}
