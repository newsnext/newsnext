import type { ApplicationState } from "@newsnext/application/transport"
import { syncBrowserTheme } from "./lib/appearance/browser-theme"
import { initialBackend, saveBackend } from "./lib/backend"
import { connectDaemonEvents, daemonCall, disconnectDaemonEvents, getDaemonBackend, setDaemonBackend, setDaemonDeepLinkScheme } from "./lib/daemon"
import { subscribeDaemonEvent } from "./lib/daemon-events"
import { registerPwa } from "./lib/pwa-update"
import { isHosted, pwaEnabled } from "./lib/runtime"
import "./styles/index.css"

syncBrowserTheme()

async function handshake() {
  // A manual handshake can start the download without initializing the stores.
  if (isHosted) document.querySelector<HTMLLinkElement>("#newsnext-app")?.relList.add("modulepreload")
  const { deepLinkScheme } = await daemonCall<{ deepLinkScheme: unknown }>("app.info", {}, { signal: AbortSignal.timeout(10000) })
  setDaemonDeepLinkScheme(deepLinkScheme)
}

async function start() {
  const { address: initialAddress, autoConnect } = initialBackend()
  // Imported application stores are bound to the origin at module initialization.
  let loadedFor: string | undefined
  async function render(ready?: Promise<void>) {
    // Installing the worker precaches the entire app. Wait until we need it.
    if (pwaEnabled && !loadedFor) registerPwa()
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
      return renderApp(snapshot)
    } catch (error) {
      if (earlyStream) disconnectDaemonEvents()
      throw error
    } finally {
      subscriptions.forEach(unsubscribe => unsubscribe())
    }
  }

  let initialError: unknown
  if (autoConnect) {
    try {
      if (isHosted) setDaemonBackend(initialAddress)
      await render(handshake())
      return
    } catch (error) {
      initialError = error
    }
  }

  const { renderConnect } = await import("./entrypoints/connect/main")
  renderConnect({ initialAddress, initialError, connect })

  async function connect(value: string) {
    setDaemonBackend(value)
    const address = getDaemonBackend()
    if (!isHosted && address !== location.origin) {
      location.assign(address)
      return
    }
    await handshake()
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
