import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import process from "node:process"
import Electrobun, { ApplicationMenu, BrowserWindow, BuildConfig, PATHS, Screen, Tray, Utils } from "electrobun/main"
import { desktopPausePath, pauseDesktop } from "../../cli/src/desktop.ts"
import { DesktopDaemon } from "./daemon.ts"
import { desktopInstance } from "./instance.ts"
import { externalUrl } from "./navigation.ts"
import { restoreFrame, restoreZoom } from "./window-state.ts"

const background = process.env.NEWSNEXT_DESKTOP_BACKGROUND === "1"
const production = process.env.NEWSNEXT_DESKTOP_PRODUCTION === undefined ? BuildConfig.getSync().isPackaged : process.env.NEWSNEXT_DESKTOP_PRODUCTION === "1"
const daemon = new DesktopDaemon(PATHS.RESOURCES_FOLDER, production)
let window: BrowserWindow | undefined
let backend = ""
let connecting: Promise<void> | undefined
let quitting: Promise<void> | undefined
let canQuit = false
let tray: Tray | undefined
let releaseInstance: (() => Promise<void>) | undefined
let windowRequested = !background
if (process.platform === "darwin") Utils.setDockIconVisible(!background)
const statePath = join(daemon.config.root, "runtime", "desktop", "window.json")
let saved: { frame?: unknown, zoom?: unknown } = {}
try {
  saved = JSON.parse(readFileSync(statePath, "utf8"))
} catch {}
let zoom = restoreZoom(saved?.zoom)
let saveTimer: ReturnType<typeof setTimeout> | undefined
function saveWindow(): void {
  clearTimeout(saveTimer)
  try {
    if (window && !window.isFullScreen() && !window.isMaximized())
      saved = { frame: window.getFrame(), zoom }
    else
      saved = { ...saved, zoom }
    mkdirSync(dirname(statePath), { recursive: true })
    writeFileSync(`${statePath}.tmp`, JSON.stringify(saved))
    renameSync(`${statePath}.tmp`, statePath)
  } catch (error) {
    console.error("Could not save window state", error)
  }
}
function scheduleSave(): void {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(saveWindow, 200)
}

function showWindow(): BrowserWindow {
  windowRequested = true
  if (process.platform === "darwin") Utils.setDockIconVisible(true)
  if (!window) {
    window = new BrowserWindow({
      title: "NewsNext",
      frame: restoreFrame(saved?.frame, Screen.getAllDisplays().sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary)).map(display => display.workArea)),
      titleBarStyle: "hiddenInset",
      spellCheck: true,
      renderer: "native",
      // The standard Electrobun preload provides native drag regions.
      sandbox: false,
      navigationRules: JSON.stringify(["^*", backend ? `${new URL(backend).origin}/*` : "about:blank"]),
      allowedProtocols: { views: false, appData: false },
      url: backend || "about:blank",
    })
    const current = window
    // Constructor HTML is loaded on a delayed SDK timer and can overwrite a
    // fast daemon connection. Load the initial page explicitly instead.
    if (!backend)
      current.webview.loadHTML("<!doctype html><meta charset='utf-8'><title>NewsNext</title><body style='font:16px system-ui;padding:48px'>Opening NewsNext…</body>")
    current.setPageZoom(zoom)
    current.on("move", scheduleSave)
    current.on("resize", scheduleSave)
    current.on("will-close", () => saveWindow())
    current.on("close", () => {
      clearTimeout(saveTimer)
      if (window === current) window = undefined
      windowRequested = false
      if (process.platform === "darwin") Utils.setDockIconVisible(false)
    })
  }
  if (window.isMinimized()) window.unminimize()
  window.show()
  window.activate()
  return window
}

function showTray(): void {
  if (tray) return
  tray = new Tray({ image: join(PATHS.RESOURCES_FOLDER, "app", "tray.png"), template: true, width: 18, height: 18 })
  tray.setMenu([
    { type: "normal", label: "NewsNext is running", enabled: false },
    { type: "separator" },
    { type: "normal", label: "Open NewsNext", action: "open" },
    { type: "normal", label: "Open in Browser", action: "browser" },
    { type: "separator" },
    { type: "normal", label: "Quit NewsNext", action: "quit" },
  ])
}

function connect(): Promise<void> {
  if (quitting)
    return Promise.reject(new Error("NewsNext is closing"))
  connecting ??= daemon.connect().then((url) => {
    const changed = backend !== url
    backend = url
    if (!quitting) {
      showTray()
      if (windowRequested) {
        const current = window
        showWindow()
        if (current && changed) {
          current.webview.setNavigationRules(["^*", `${new URL(url).origin}/*`])
          current.webview.loadURL(url)
        }
      }
    }
  }).finally(() => {
    connecting = undefined
  })
  return connecting
}

function reportError(error: unknown): void {
  console.error(error)
  if (windowRequested)
    void Utils.showMessageBox({ type: "error", title: "Could not open NewsNext", message: String(error), buttons: ["OK"] })
}

function quit(explicit = true): void {
  quitting ??= (async () => {
    try {
      saveWindow()
      if (releaseInstance && explicit) pauseDesktop(daemon.config.root)
      await daemon.close()
      tray?.remove()
      await releaseInstance?.()
      canQuit = true
      Utils.quit()
    } catch (error) {
      quitting = undefined
      await Utils.showMessageBox({ type: "error", title: "Could not quit NewsNext", message: String(error), buttons: ["OK"] })
    }
  })()
}

function menuAction(action: string): void {
  if (action === "open") {
    windowRequested = true
    showWindow()
    if (!backend) void connect().catch(reportError)
  } else if (action === "browser" && backend) {
    Utils.openExternal(backend)
  } else if (action === "reconnect") {
    void connect().catch(reportError)
  } else if (action === "reload" && window && backend) {
    window.webview.executeJavascript("location.reload()")
  } else if (["zoom-in", "zoom-out", "zoom-reset"].includes(action) && window) {
    zoom = action === "zoom-reset" ? 1 : Math.max(0.5, Math.min(2, Math.round((zoom + (action === "zoom-in" ? 0.1 : -0.1)) * 10) / 10))
    window.setPageZoom(zoom)
    scheduleSave()
  } else if (action === "quit") {
    quit()
  }
}
ApplicationMenu.setApplicationMenu([
  { label: "NewsNext", submenu: [
    { role: "about", label: "About NewsNext" },
    ...(process.platform === "darwin"
      ? [
          { type: "separator" as const },
          { role: "hide", label: "Hide NewsNext", accelerator: "h" },
          { role: "hideOthers" },
          { role: "showAll" },
        ]
      : []),
    { type: "separator" },
    { label: "Quit NewsNext", action: "quit", accelerator: "q" },
  ] },
  { label: "File", submenu: [
    { label: "Open in Browser", action: "browser" },
    { type: "separator" },
    { role: "close", label: "Close Window", accelerator: "w" },
  ] },
  { label: "Edit", submenu: [
    { role: "undo", accelerator: "z" },
    { role: "redo" },
    { type: "separator" },
    { role: "cut", accelerator: "x" },
    { role: "copy", accelerator: "c" },
    { role: "paste", accelerator: "v" },
    { role: "pasteAndMatchStyle" },
    { role: "delete" },
    { type: "separator" },
    { role: "selectAll", accelerator: "a" },
  ] },
  { label: "View", submenu: [
    { label: "Reload", action: "reload", accelerator: "r" },
    { type: "separator" },
    { label: "Actual Size", action: "zoom-reset", accelerator: "0" },
    { label: "Zoom In", action: "zoom-in", accelerator: "+" },
    { label: "Zoom Out", action: "zoom-out", accelerator: "-" },
    { type: "separator" },
    { role: "toggleFullScreen" },
    { type: "separator" },
    { label: "Reconnect", action: "reconnect" },
  ] },
  { label: "Window", submenu: [
    { role: "minimize", accelerator: "m" },
    { role: "zoom" },
    { type: "separator" },
    { label: "Show Main Window", action: "open", accelerator: "1" },
    { role: "bringAllToFront" },
  ] },
])
Electrobun.events.on("application-menu-clicked", event => menuAction(event.data.action))
Electrobun.events.on("tray-clicked", event => menuAction(event.data.action))
Electrobun.events.on("reopen", () => menuAction("open"))
Electrobun.events.on("before-quit", (event) => {
  if (!canQuit) {
    event.response = { allow: false }
    quit()
  }
})
Electrobun.events.on("new-window-open", (event) => {
  const detail = (event as { data: { detail: string | { url: string } } }).data.detail
  let value: unknown = detail
  if (typeof detail === "string") {
    try {
      value = JSON.parse(detail)
    } catch {}
  }
  const url = externalUrl(typeof value === "object" && value !== null ? (value as { url?: string }).url : value)
  if (url)
    Utils.openExternal(url)
})

process.once("SIGTERM", () => quit())
process.once("SIGINT", () => quit())
async function start(): Promise<void> {
  try {
    releaseInstance = await desktopInstance(daemon.config, background, async (method) => {
      if (!["background", "open", "status", "restart"].includes(method)) throw new Error("Unknown desktop command")
      if (method === "open") menuAction("open")
      if (method === "restart") await daemon.restart()
      if (method !== "status") await connect()
      return { pid: process.pid, windowVisible: Boolean(window), trayVisible: tray?.visible ?? false, backend }
    })
    if (!releaseInstance) {
      canQuit = true
      Utils.quit()
    } else {
      if (background && existsSync(desktopPausePath(daemon.config.root)))
        throw new Error("NewsNext was stopped. Open the app to resume.")
      if (!background) rmSync(desktopPausePath(daemon.config.root), { force: true })
      if (windowRequested) showWindow()
      await connect()
      void daemon.closed.then(() => {
        if (!quitting) quit(false)
      })
    }
  } catch (error) {
    reportError(error)
    quit(false)
  }
}
void start()
