import { POPUP_ERROR } from "@newsnext/application/popup"
import { BACKEND_STORAGE_KEY, daemonFetch, daemonSessionKey, setDaemonBackend, setDaemonToken } from "./lib/daemon"
import { connectDesktop, isDesktop, notifyDesktopRendered, openDesktopExternal, openDesktopPeek } from "./lib/desktop"
import { isExtensionPopup } from "./lib/popup"

async function authenticate(path: "login" | "embed", input: object): Promise<void> {
  const response = await daemonFetch(`/api/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input), signal: AbortSignal.timeout(10000) })
  const value = await response.json() as {
    token?: string
    error?: {
      message: string
    }
  }
  if (!response.ok || !value.token)
    throw new Error(value.error?.message ?? "Sign in failed")
  setDaemonToken(value.token)
  if (path === "login" || location.pathname !== "/radar.html")
    sessionStorage.setItem(daemonSessionKey(), value.token)
}
async function mount(): Promise<void> {
  const { initializeMotionPreferences } = await import("./lib/motion-preferences")
  initializeMotionPreferences()
  if (location.pathname === "/radar.html")
    await import("./entrypoints/radar-popup/main")
  else
    await import("./entrypoints/app/main")
}
async function start(): Promise<void> {
  if (isDesktop()) {
    const connection = await connectDesktop()
    setDaemonBackend(connection.backend)
    setDaemonToken(connection.token)
    const desktopNavigation = await import("./lib/desktop-navigation")
    for (const name of ["click", "auxclick"] as const) {
      document.addEventListener(name, event => desktopNavigation.openDesktopLink(event, (url, external) => {
        void (external ? openDesktopExternal(url) : openDesktopPeek(url)).catch(console.error)
      }))
    }
    await mount()
    return
  }
  const fragment = new URLSearchParams(location.hash.slice(1))
  const ticket = fragment.get("ticket")
  if (ticket) {
    history.replaceState(null, "", location.pathname + location.search)
    await authenticate("embed", { ticket })
    await mount()
    return
  }
  if (!isExtensionPopup()) {
    const selected = localStorage.getItem(BACKEND_STORAGE_KEY)
    if (selected)
      setDaemonBackend(selected)
    if (new URLSearchParams(location.search).has("connect") || (import.meta.env.MODE === "hosted" && !selected)) {
      await showConnection()
      return
    }
  }
  await connect()
}
async function readAuthenticationSettings(): Promise<{
  requireToken: boolean
}> {
  const response = await daemonFetch("/api/auth", { signal: AbortSignal.timeout(10000) })
  const value = await response.json() as {
    requireToken?: unknown
    error?: {
      message?: string
    }
  }
  if (!response.ok)
    throw new Error(value.error?.message ?? "Could not read daemon authentication settings")
  if (typeof value.requireToken !== "boolean")
    throw new Error("Invalid NewsNext server")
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
      await authenticate("login", { token: accessToken })
    localStorage.setItem(BACKEND_STORAGE_KEY, address)
    // Reload to dispose every query, event stream and in-memory store from the previous daemon.
    location.replace(new URL("/", location.origin).href)
  }
  solidRoot.renderPersistentSolidRoot(document.getElementById("root")!, () => solidDom.createComponent(backendConnection.BackendConnection, { connect, initialError: error }))
}
void start().catch((error) => {
  if (isExtensionPopup()) {
    window.parent.postMessage({ type: POPUP_ERROR, message: String(error) }, "*")
    document.getElementById("root")!.textContent = String(error)
  } else if (isDesktop()) {
    document.getElementById("root")!.textContent = String(error)
    void notifyDesktopRendered(String(error)).catch(console.error)
  } else {
    void showConnection(String(error))
  }
})
