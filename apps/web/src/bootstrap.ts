import { POPUP_ERROR } from "@newsnext/application/popup"
import { daemonFetch, setDaemonToken } from "./lib/daemon"
import { isExtensionPopup } from "./lib/popup"

async function authenticate(path: "login" | "embed", input: object): Promise<void> {
  const response = await daemonFetch(`/api/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) })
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
    sessionStorage.setItem("newsnext-session", value.token)
}
async function mount(): Promise<void> {
  if (location.pathname === "/radar.html")
    await import("./entrypoints/radar-popup/main")
  else
    await import("./entrypoints/app/main")
}
async function start(): Promise<void> {
  const fragment = new URLSearchParams(location.hash.slice(1))
  const ticket = fragment.get("ticket")
  if (ticket) {
    history.replaceState(null, "", location.pathname + location.search)
    await authenticate("embed", { ticket })
    await mount()
    return
  }
  const authResponse = await daemonFetch("/api/auth")
  if (!authResponse.ok) throw new Error("Could not read daemon authentication settings")
  const { requireToken } = await authResponse.json() as { requireToken: boolean }
  if (!requireToken) {
    await mount()
    return
  }
  const stored = sessionStorage.getItem("newsnext-session")
  if (stored) {
    setDaemonToken(stored)
    const response = await daemonFetch("/api/rpc", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ method: "app.state" }) })
    if (response.ok) {
      await mount()
      return
    }
    sessionStorage.removeItem("newsnext-session")
  }
  const root = document.getElementById("root")!
  const form = document.createElement("form")
  const title = document.createElement("h1")
  const input = document.createElement("input")
  const button = document.createElement("button")
  const message = document.createElement("p")
  title.textContent = "NewsNext"
  input.type = "password"
  input.required = true
  input.autocomplete = "current-password"
  input.placeholder = "Daemon access token"
  input.setAttribute("aria-label", "Daemon access token")
  button.textContent = "Sign in"
  button.type = "submit"
  form.style.cssText = "max-width:360px;margin:15vh auto;font:16px system-ui;padding:24px"
  input.style.cssText = "box-sizing:border-box;width:100%;padding:12px;margin-bottom:16px"
  message.setAttribute("role", "alert")
  form.append(title, input, button, message)
  root.replaceChildren(form)
  form.onsubmit = (event) => {
    event.preventDefault()
    button.disabled = true
    void authenticate("login", { token: input.value }).then(() => {
      root.replaceChildren()
      return mount()
    }).catch((error) => {
      message.textContent = String(error)
      button.disabled = false
    })
  }
}
void start().catch((error) => {
  if (isExtensionPopup()) window.parent.postMessage({ type: POPUP_ERROR, message: String(error) }, "*")
  document.getElementById("root")!.textContent = String(error)
})
