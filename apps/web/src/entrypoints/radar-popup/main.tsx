import { QueryClient } from "@tanstack/react-query"
import { AppProvider } from "@/components/app-provider"
import { RadarPopup } from "@/components/popup/radar-popup"
import { observePopupFrame } from "@/lib/popup"
import { renderPersistentReactRoot } from "@/lib/react-root"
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
  renderPersistentReactRoot(rootElement, <App />)
  const stopObserving = observePopupFrame(rootElement)
  window.addEventListener("pagehide", stopObserving, { once: true })
}

void renderApp()
