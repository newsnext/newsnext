import type { RadarRequest } from "./lib/radar/launch"
import { syncBrowserTheme } from "./lib/appearance/browser-theme"
import { BACKEND_STORAGE_KEY, daemonCall, setDaemonBackend, setDaemonDeepLinkScheme } from "./lib/daemon"
import { readRadarLaunch } from "./lib/radar/launch"
import "./styles/index.css"

syncBrowserTheme()

async function mount(radar?: RadarRequest): Promise<void> {
  const { initializeMotionPreferences } = await import("./lib/motion-preferences")
  initializeMotionPreferences()
  const { renderApp } = await import("./entrypoints/app/main")
  await renderApp(radar)
}
async function start(): Promise<void> {
  const radar = readRadarLaunch()
  const selected = radar ? null : localStorage.getItem(BACKEND_STORAGE_KEY)
  if (selected)
    setDaemonBackend(selected)
  if (new URLSearchParams(location.search).has("connect") || (import.meta.env.MODE === "hosted" && !selected)) {
    await showConnection()
    return
  }
  await readDaemonInfo()
  await mount(radar)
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
void start().catch(error => showConnection(String(error)))
