import { QueryClient } from "@tanstack/solid-query"
import { AppProvider } from "@/components/app-provider"
import { RadarPopup } from "@/components/popup/radar-popup"
import { observePopupFrame } from "@/lib/popup"
import { renderPersistentSolidRoot } from "@/lib/solid-root"
import { initializeDaemonState } from "@/store/daemon-state"
import "@/styles/index.css"
import "./style.css"

const queryClient = new QueryClient()
function App() {
  return (
    <AppProvider queryClient={queryClient}>
      <RadarPopup />
    </AppProvider>
  )
}
async function renderApp(): Promise<void> {
  await initializeDaemonState()
  const rootElement = document.getElementById("root")!
  renderPersistentSolidRoot(rootElement, () => <App />)
  const stopObserving = observePopupFrame(rootElement)
  window.addEventListener("pagehide", stopObserving, { once: true })
}
void renderApp()
