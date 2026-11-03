import { QueryClient } from "@tanstack/solid-query"
import { createBrowserHistory, createHashHistory, createRouter, RouterProvider } from "@tanstack/solid-router"
import { onCleanup } from "solid-js"
import { AppProvider } from "@/components/app-provider"
import { isDesktop, notifyDesktopRendered } from "@/lib/desktop"
import { subscribeToDesktopRoutes } from "@/lib/desktop-router"
import { stageExternalRssRadarIntent } from "@/lib/radar"
import { renderPersistentSolidRoot } from "@/lib/solid-root"
import { syncThemeFavicon, THEME_COLOR_KEY } from "@/lib/utils/swith-theme"
import { initializeDaemonState } from "@/store/daemon-state"
import { routeTree } from "./routeTree"
import "@/styles/index.css"

void syncThemeFavicon(localStorage.getItem(THEME_COLOR_KEY) ?? "red")
const externalRssLocation = stageExternalRssRadarIntent(window.location.pathname, window.location.search)
if (externalRssLocation) {
  window.history.replaceState(window.history.state, "", externalRssLocation)
}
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
async function renderApp(): Promise<void> {
  await initializeDaemonState()
  const unsubscribe = await subscribeToDesktopRoutes(href => router.navigate({ href }))
  const rootElement = document.getElementById("root")!
  renderPersistentSolidRoot(rootElement, () => {
    onCleanup(unsubscribe)
    return <App />
  })
}
void renderApp().catch((error) => {
  console.error(error)
  if (isDesktop())
    void notifyDesktopRendered(String(error)).catch(console.error)
})
