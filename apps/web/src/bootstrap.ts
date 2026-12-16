import type { ApplicationState } from "@newsnext/application/transport"
import { syncBrowserTheme } from "./lib/appearance/browser-theme"
import { initialBackend, saveBackend } from "./lib/backend"
import { connectDaemonEvents, daemonCall, disconnectDaemonEvents, getDaemonBackend, setDaemonBackend, setDaemonDeepLinkScheme } from "./lib/daemon"
import { subscribeDaemonEvent } from "./lib/daemon-events"
import { registerPwa } from "./lib/pwa-update"
import { readRadarLaunch } from "./lib/radar/launch"
import { isHosted, pwaEnabled } from "./lib/runtime"
import "./styles/index.css"

syncBrowserTheme()
if (pwaEnabled) registerPwa()

async function readDaemonInfo() {
  const { deepLinkScheme } = await daemonCall<{ deepLinkScheme: unknown }>("app.info", {}, { signal: AbortSignal.timeout(10000) })
  setDaemonDeepLinkScheme(deepLinkScheme)
}

async function start() {
  const radar = readRadarLaunch()
  const { address: initialAddress, autoConnect } = initialBackend()
  // Imported application stores are bound to the origin at module initialization.
  let loadedFor: string | undefined
  async function render(ready?: Promise<void>) {
    loadedFor = getDaemonBackend()
    const earlyStream = !isHosted && ready !== undefined
    let snapshot: ApplicationState | undefined
    const invalidate = () => {
      snapshot = undefined
    }
    // Keep the initial snapshot only while it is current, until the store takes over.
    const subscriptions = earlyStream
      ? [
          subscribeDaemonEvent("state", (state) => {
            snapshot = state
          }),
          subscribeDaemonEvent("settings.changed", invalidate),
          subscribeDaemonEvent("disconnected", invalidate),
        ]
      : []
    try {
      if (earlyStream) connectDaemonEvents()
      const [{ renderApp }] = await Promise.all([import("./entrypoints/app/main"), ready])
      // The store subscribes synchronously and owns cleanup once rendering starts.
      return renderApp(radar, snapshot)
    } catch (error) {
      if (earlyStream) disconnectDaemonEvents()
      throw error
    } finally {
      subscriptions.forEach(unsubscribe => unsubscribe())
    }
  }

  let initialError: string | undefined
  if (autoConnect) {
    try {
      if (isHosted) setDaemonBackend(initialAddress)
      await render(readDaemonInfo())
      return
    } catch (error) {
      initialError = String(error)
    }
  }

  const { renderBackendConnection } = await import("./components/backend-connection")
  renderBackendConnection({ initialAddress, initialError, connect })

  async function connect(value: string) {
    setDaemonBackend(value)
    const address = getDaemonBackend()
    if (!isHosted && address !== location.origin) {
      location.assign(address)
      return
    }
    await readDaemonInfo()
    if (isHosted) saveBackend(address)
    const url = new URL(location.href)
    url.searchParams.delete("connect")
    if (loadedFor && loadedFor !== address) {
      location.replace(url.href)
      return
    }
    if (url.href !== location.href) history.replaceState(history.state, "", url)
    await render()
  }
}

void start()
