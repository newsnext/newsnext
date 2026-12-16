import { syncBrowserTheme } from "./lib/appearance/browser-theme"
import { BACKEND_STORAGE_KEY, daemonCall, getDaemonBackend, setDaemonBackend, setDaemonDeepLinkScheme } from "./lib/daemon"
import { watchUpdates } from "./lib/pwa-update"
import { readRadarLaunch } from "./lib/radar/launch"
import "./styles/index.css"

syncBrowserTheme()
const hosted = import.meta.env.MODE === "hosted"

async function start(): Promise<void> {
  const radar = readRadarLaunch()
  const selected = hosted && !radar ? localStorage.getItem(BACKEND_STORAGE_KEY) ?? undefined : undefined
  if (new URLSearchParams(location.search).has("connect") || (hosted && !selected))
    return showConnection(selected)
  if (selected)
    setDaemonBackend(selected)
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
async function showConnection(initialAddress?: string, initialError?: string): Promise<void> {
  const { renderBackendConnection } = await import("./components/backend-connection")
  const connect = async (address: string) => {
    if (!hosted && address !== location.origin) {
      location.assign(address)
      return
    }
    setDaemonBackend(address)
    await readDaemonInfo()
    if (hosted) localStorage.setItem(BACKEND_STORAGE_KEY, address)
    // Reload to dispose every query, event stream and in-memory store from the previous daemon.
    const destination = new URL(location.href)
    destination.searchParams.delete("connect")
    location.replace(destination.href)
  }
  renderBackendConnection({ connect, initialAddress, initialError })
}

if (import.meta.env.PROD && hosted && window.isSecureContext && "serviceWorker" in navigator) {
  const page = document.querySelector<HTMLMetaElement>("meta[name=newsnext-version]")?.content
  if (page) watchUpdates(page)
  void navigator.serviceWorker.register("/sw.js").catch(error => console.warn("Service worker registration failed", error))
}
void start().catch(error => showConnection(getDaemonBackend(), String(error)))
