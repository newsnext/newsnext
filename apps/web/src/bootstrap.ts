import { syncBrowserTheme } from "./lib/appearance/browser-theme"
import { BACKEND_STORAGE_KEY, daemonFetch, daemonSessionKey, setDaemonBackend, setDaemonDeepLinkScheme, setDaemonToken } from "./lib/daemon"
import { connectDesktop, isDesktop, notifyDesktopRendered } from "./lib/desktop/index"
import "./styles/index.css"

syncBrowserTheme()

async function authenticate(input: object): Promise<void> {
  const response = await daemonFetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input), signal: AbortSignal.timeout(10000) })
  const value = await response.json() as {
    token?: string
    error?: {
      message: string
    }
  }
  if (!response.ok || !value.token)
    throw new Error(value.error?.message ?? "Sign in failed")
  setDaemonToken(value.token)
  sessionStorage.setItem(daemonSessionKey(), value.token)
}
async function mount(): Promise<void> {
  const { initializeMotionPreferences } = await import("./lib/motion-preferences")
  initializeMotionPreferences()
  await import("./entrypoints/app/main")
}
async function start(): Promise<void> {
  if (isDesktop()) {
    const connection = await connectDesktop()
    setDaemonBackend(connection.backend)
    setDaemonToken(connection.token)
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
  await connect()
}
async function readAuthenticationSettings(): Promise<{
  requireToken: boolean
}> {
  const response = await daemonFetch("/api/auth", { signal: AbortSignal.timeout(10000) })
  const value = await response.json() as {
    requireToken?: unknown
    deepLinkScheme?: unknown
    error?: {
      message?: string
    }
  }
  if (!response.ok)
    throw new Error(value.error?.message ?? "Could not read daemon authentication settings")
  if (typeof value.requireToken !== "boolean")
    throw new Error("Invalid NewsNext server")
  setDaemonDeepLinkScheme(value.deepLinkScheme)
  return {
    requireToken: value.requireToken,
  }
}
async function connect(): Promise<void> {
  const authentication = await readAuthenticationSettings()
  if (!authentication.requireToken) {
    await mount()
    return
  }
  const stored = sessionStorage.getItem(daemonSessionKey())
  if (stored) {
    setDaemonToken(stored)
    const response = await daemonFetch("/api/rpc", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ method: "app.state" }) })
    if (response.ok) {
      await mount()
      return
    }
    sessionStorage.removeItem(daemonSessionKey())
  }
  await showConnection()
}
async function showConnection(error?: string): Promise<void> {
  const backendConnection = await import("./components/backend-connection")
  const solidDom = await import("@solidjs/web")
  const solidRoot = await import("./lib/solid-root")
  const connect = async (address: string, accessToken: string) => {
    setDaemonBackend(address)
    const settings = await readAuthenticationSettings()
    if (settings.requireToken)
      await authenticate({ token: accessToken })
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
