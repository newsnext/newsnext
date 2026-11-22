import { syncBrowserTheme } from "./lib/appearance/browser-theme"
import { BACKEND_STORAGE_KEY, daemonCall, setDaemonBackend, setDaemonDeepLinkScheme, setDesktopSessionToken } from "./lib/daemon"
import { connectDesktop, isDesktop, notifyDesktopRendered } from "./lib/desktop/index"
import "./styles/index.css"

syncBrowserTheme()

async function mount(): Promise<void> {
  const { initializeMotionPreferences } = await import("./lib/motion-preferences")
  initializeMotionPreferences()
  const { renderApp } = await import("./entrypoints/app/main")
  await renderApp()
}
async function start(): Promise<void> {
  if (isDesktop()) {
    const connection = await connectDesktop()
    setDaemonBackend(connection.backend)
    setDesktopSessionToken(connection.token)
    await mount()
    return
  }
  const selected = localStorage.getItem(BACKEND_STORAGE_KEY)
  if (selected)
    setDaemonBackend(selected)
  if (new URLSearchParams(location.search).has("connect") || (import.meta.env.MODE === "hosted" && !selected)) {
    await showConnection()
    return
  }
  await readDaemonInfo()
  await mount()
}
async function readDaemonInfo(): Promise<void> {
  const { deepLinkScheme } = await daemonCall<{ deepLinkScheme: unknown }>("app.info", {}, AbortSignal.timeout(10000))
  setDaemonDeepLinkScheme(deepLinkScheme)
}
async function showConnection(error?: string): Promise<void> {
  const backendConnection = await import("./components/backend-connection")
  const solidDom = await import("@solidjs/web")
  const solidRoot = await import("./lib/solid-root")
  const connect = async (address: string) => {
    setDaemonBackend(address)
    await readDaemonInfo()
    localStorage.setItem(BACKEND_STORAGE_KEY, address)
    // Reload to dispose every query, event stream and in-memory store from the previous daemon.
    location.replace(new URL("/", location.origin).href)
  }
  solidRoot.renderPersistentSolidRoot(document.getElementById("root")!, () => solidDom.createComponent(backendConnection.BackendConnection, { connect, initialError: error }))
}
void start().catch((error) => {
  if (isDesktop()) {
    document.getElementById("root")!.textContent = String(error)
    void notifyDesktopRendered(String(error)).catch(console.error)
  } else {
    void showConnection(String(error))
  }
})
