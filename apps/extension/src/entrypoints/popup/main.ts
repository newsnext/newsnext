import { isPopupError, isPopupRequest, isPopupState, POPUP_MIN_HEIGHT, POPUP_RECONNECT } from "@newsnext/application/popup"
import { browser } from "@wxt-dev/browser"
import iconUrl from "../../../public/icon/icon.svg?url"
import "./style.css";

(document.getElementById("connection-icon") as HTMLImageElement).src = iconUrl
document.title = browser.runtime.getManifest().name
const connection = document.getElementById("connection")!
const title = document.getElementById("connection-title")!
const message = document.getElementById("connection-message")!
const errorPanel = document.getElementById("connection-error")!
const iframe = document.getElementById("radar") as HTMLIFrameElement
let daemonOrigin: string | undefined
let context: {
  tabId: number
  url: string
  title?: string
}
function resize(height: number): void {
  document.documentElement.style.height = `${height}px`
  document.body.style.height = `${height}px`
}
function setDark(dark: boolean): void {
  document.documentElement.classList.toggle("dark", dark)
  document.documentElement.style.colorScheme = dark ? "dark" : "light"
}
setDark(matchMedia("(prefers-color-scheme: dark)").matches)
window.addEventListener("message", (event: MessageEvent<unknown>) => {
  if (!daemonOrigin || event.source !== iframe.contentWindow || event.origin !== daemonOrigin)
    return
  if (event.data && typeof event.data === "object" && "type" in event.data && event.data.type === POPUP_RECONNECT) {
    void start().catch(failed)
    return
  }
  if (isPopupError(event.data)) {
    failed(new Error(event.data.message))
    return
  }
  if (isPopupState(event.data)) {
    setDark(event.data.dark)
    resize(event.data.height)
    iframe.hidden = false
    iframe.style.visibility = ""
    connection.hidden = true
    return
  }
  if (!isPopupRequest(event.data) || event.ports.length !== 1)
    return
  const request = event.data
  const port = event.ports[0]!
  const run = async (): Promise<unknown> => {
    const result = await browser.runtime.sendMessage({ type: "popup", context }) as {
      url: string
    }
    const url = validatedPopupUrl(result.url)
    url.pathname = "/"
    if (request.settingsTab)
      url.searchParams.set("settings", request.settingsTab)
    await browser.tabs.create({ url: url.href })
    return true
  }
  void run().then(result => port.postMessage({ result }), error => port.postMessage({ error: String(error) })).finally(() => port.close())
})
function validatedPopupUrl(value: string): URL {
  const url = new URL(value)
  if (url.hostname !== "127.0.0.1" || url.protocol !== "http:" || url.pathname !== "/radar.html")
    throw new Error("Invalid daemon popup URL")
  return url
}
async function start(): Promise<void> {
  title.textContent = "Radar · Scanning…"
  errorPanel.hidden = true
  connection.hidden = false
  iframe.hidden = true
  resize(POPUP_MIN_HEIGHT)
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
  if (tab?.id === undefined)
    throw new Error("Open a browser tab to use Radar.")
  context = { tabId: tab.id, url: tab.url ?? "about:blank", title: tab.title }
  const result = await browser.runtime.sendMessage({ type: "popup", context }) as {
    url: string
  }
  const url = validatedPopupUrl(result.url)
  daemonOrigin = url.origin
  iframe.src = url.href
  // Reserve layout for the iframe while the existing Radar UI mounts.
  iframe.hidden = false
  iframe.style.visibility = "hidden"
}
function failed(error: unknown): void {
  iframe.hidden = true
  connection.hidden = false
  title.textContent = "Radar"
  message.textContent = `${String(error)}. Start NewsNext and check its browser connection.`
  errorPanel.hidden = false
  resize(Math.max(POPUP_MIN_HEIGHT, Math.ceil(connection.getBoundingClientRect().height)))
}
iframe.addEventListener("load", () => {
  iframe.style.visibility = ""
})
document.getElementById("retry")!.addEventListener("click", () => {
  void start().catch(failed)
})
void start().catch(failed)
