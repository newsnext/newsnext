import { syncBrowserTheme } from "./lib/appearance/browser-theme"
import { BACKEND_STORAGE_KEY, daemonCall, getDaemonBackend, setDaemonBackend, setDaemonDeepLinkScheme } from "./lib/daemon"
import { readRadarLaunch } from "./lib/radar/launch"
import "./styles/index.css"

syncBrowserTheme()

async function start(): Promise<void> {
  const radar = readRadarLaunch()
  const selected = radar ? null : localStorage.getItem(BACKEND_STORAGE_KEY)
  if (selected)
    setDaemonBackend(selected)
  if (new URLSearchParams(location.search).has("connect") || (import.meta.env.MODE === "hosted" && !selected)) {
    await showConnection()
    return
  }
  const [, { initializeMotionPreferences }, { renderApp }] = await Promise.all([
    readDaemonInfo(),
    import("./lib/motion-preferences"),
    import("./entrypoints/app/main"),
  ])
  initializeMotionPreferences()
  await renderApp(radar)
}
async function readDaemonInfo(): Promise<void> {
  const { deepLinkScheme } = await daemonCall<{ deepLinkScheme: unknown }>("app.info", {}, { signal: AbortSignal.timeout(10000) })
  setDaemonDeepLinkScheme(deepLinkScheme)
}
async function showConnection(error?: string): Promise<void> {
  const backendConnection = await import("./components/backend-connection")
  const solidDom = await import("@solidjs/web")
  const solidRoot = await import("./lib/solid-root")
  const initialAddress = error ? getDaemonBackend() : undefined
  const connect = async (address: string) => {
    if (import.meta.env.MODE !== "hosted" && address !== location.origin) {
      location.assign(address)
      return
    }
    setDaemonBackend(address)
    await readDaemonInfo()
    localStorage.setItem(BACKEND_STORAGE_KEY, address)
    // Reload to dispose every query, event stream and in-memory store from the previous daemon.
    const destination = new URL(location.href)
    destination.searchParams.delete("connect")
    location.replace(destination.href)
  }
  solidRoot.renderPersistentSolidRoot(document.getElementById("root")!, () => solidDom.createComponent(backendConnection.BackendConnection, { connect, initialAddress, initialError: error }))
}
void start().catch(error => showConnection(String(error)))
