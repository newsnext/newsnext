import type { DesktopRPC } from "./rpc-schema.ts"
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import process from "node:process"
import Electrobun, { ApplicationMenu, BrowserView, BrowserWindow, BuildConfig, PATHS, Screen, Tray, Utils } from "electrobun/main"
import { installDesktopCLI } from "./cli.ts"
import { ClientSession } from "./client-session.ts"
import { DesktopDaemon } from "./daemon.ts"
import { desktopPausePath, isWebServerChange, pauseDesktop } from "./host.ts"
import { desktopInstance } from "./instance.ts"
import { desktopDevelopmentUrl, desktopNavigationRules, desktopPreload, externalUrl } from "./navigation.ts"
import { enableHighRefreshRate } from "./webview-preferences.ts"
import { WindowReadiness } from "./window-readiness.ts"
import { restoreFrame, restoreZoom } from "./window-state.ts"

const background = process.env.NEWSNEXT_DESKTOP_BACKGROUND === "1"
const production = process.env.NEWSNEXT_DESKTOP_PRODUCTION === undefined ? BuildConfig.getSync().isPackaged : process.env.NEWSNEXT_DESKTOP_PRODUCTION === "1"
const developmentServer = desktopDevelopmentUrl(process.env.NEWSNEXT_DEV_WEB_URL, BuildConfig.getSync().isPackaged || production)
let developmentUrl: string | undefined
let frontend = "views://web/index.html"
const daemon = new DesktopDaemon(PATHS.RESOURCES_FOLDER, production, developmentServer)
let window: BrowserWindow | undefined
let windowReadiness: WindowReadiness | undefined
let backend = ""
let connecting: Promise<void> | undefined
let quitting: Promise<void> | undefined
let canQuit = false
let tray: Tray | undefined
let releaseInstance: (() => Promise<void>) | undefined
let windowRequested = !background
let settingsRequested = false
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
    let session: ClientSession
    let current: BrowserWindow
    const readiness = new WindowReadiness(() => revealWindow(current), reportError)
    const rpc = BrowserView.defineRPC<DesktopRPC>({
      maxRequestTime: Infinity,
      handlers: {
        requests: {
          connect: async ({ id }) => {
            const connection = await session.connect()
            backend = connection.backend
            current.webview.setNavigationRules(desktopNavigationRules(connection.backend, developmentUrl))
            readiness.start(id)
            return { id, ...connection }
          },
          request: async input => ({ id: input.id, response: await session.request(input) }),
          rendered: ({ id, error }) => readiness.complete(id, error),
        },
        messages: {
          cancel: ({ id }) => session.cancel(id),
          openExternal: ({ url }) => openExternal(url),
        },
      },
    })
    session = new ClientSession(daemon, (event) => {
      if (isWebServerChange(event)) {
        const next = new URL(backend)
        next.port = String(event.payload.port)
        backend = next.origin
        current.webview.setNavigationRules(desktopNavigationRules(backend, developmentUrl))
      }
      void Promise.resolve(rpc.send.event(event)).catch(console.error)
    })
    window = new BrowserWindow({
      hidden: true,
      activate: false,
      title: "NewsNext",
      frame: restoreFrame(saved?.frame, Screen.getAllDisplays().sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary)).map(display => display.workArea)),
      // Electrobun keeps native controls in hiddenInset only on macOS.
      titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
      spellCheck: true,
      renderer: "native",
      // The standard Electrobun preload provides native drag regions.
      sandbox: false,
      navigationRules: JSON.stringify(desktopNavigationRules(undefined, developmentUrl)),
      allowedProtocols: { views: true, appData: false },
      viewsRoot: join(PATHS.RESOURCES_FOLDER, "app", "daemon"),
      preload: desktopPreload(readFileSync(join(PATHS.RESOURCES_FOLDER, "app", "desktop-bridge.js"), "utf8"), developmentUrl),
      rpc,
      url: frontend,
    })
    enableHighRefreshRate(PATHS.RESOURCES_FOLDER)
    current = window
    windowReadiness = readiness
    readiness.start()
    current.setPageZoom(zoom)
    current.on("move", scheduleSave)
    current.on("resize", scheduleSave)
    current.on("will-close", () => saveWindow())
    current.on("close", () => {
      session.dispose()
      readiness.dispose()
      clearTimeout(saveTimer)
      if (window === current) {
        window = undefined
        windowReadiness = undefined
      }
      windowRequested = false
      if (process.platform === "darwin") Utils.setDockIconVisible(false)
    })
  }
  if (windowReadiness?.state === "ready") {
    revealWindow(window)
  } else if (windowReadiness?.state === "failed") {
    windowReadiness.start()
    window.webview.executeJavascript("location.reload()")
  }
  return window
}

function revealWindow(current: BrowserWindow): void {
  if (window !== current || !windowRequested || quitting) return
  if (current.isMinimized()) current.unminimize()
  current.show()
  current.activate()
  if (settingsRequested) {
    settingsRequested = false
    current.webview.executeJavascript("window.dispatchEvent(new Event('newsnext:open-settings'))")
  }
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
    backend = url
    if (!quitting) {
      showTray()
      if (windowRequested) showWindow()
    }
  }).finally(() => {
    connecting = undefined
  })
  return connecting
}

function reportError(error: unknown): void {
  if (quitting) return
  console.error(error)
  if (windowRequested)
    void Utils.showMessageBox({ type: "error", title: "Could not open NewsNext", message: String(error), buttons: ["OK"] })
}

function quit(explicit = true): void {
  quitting ??= (async () => {
    try {
      saveWindow()
      windowReadiness?.dispose()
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
  if (quitting) return
  if (action === "install-cli") {
    void installDesktopCLI(PATHS.RESOURCES_FOLDER).then(path => Utils.showMessageBox({
      type: "info",
      title: "Command Line Tool Installed",
      message: `Installed at ${path}. Run newsnext in your terminal. Add ~/.local/bin to PATH if needed.`,
      buttons: ["OK"],
    })).catch(reportError)
  } else if (action === "settings") {
    settingsRequested = true
    menuAction("open")
  } else if (action === "open") {
    windowRequested = true
    showWindow()
    if (!backend) void connect().catch(reportError)
  } else if (action === "browser") {
    void daemon.connect().then(url => Utils.openExternal(developmentUrl ?? url)).catch(reportError)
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
    { type: "separator" },
    { label: "Settings…", action: "settings", accelerator: "," },
    { label: "Install Command Line Tool…", action: "install-cli" },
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
  const detail = event.data.detail
  openExternal(typeof detail === "string" ? detail : detail.url)
})

function openExternal(value: unknown): void {
  const url = externalUrl(value)
  if (url) Utils.openExternal(url)
}

process.once("SIGTERM", () => quit())
process.once("SIGINT", () => quit())
async function start(): Promise<void> {
  try {
    if (developmentServer) {
      const deadline = Date.now() + 10000
      // Vite and the native host start together; a cold Vite startup can finish later.
      while (true) {
        if (quitting) return
        try {
          const response = await fetch(new URL("/__newsnext_dev", developmentServer), { signal: AbortSignal.timeout(1000) })
          const server = await response.json() as { app?: string, endpoint?: string }
          if (!response.ok || server.app !== "newsnext-app" || server.endpoint !== daemon.config.endpoint) throw new Error("Not a NewsNext development server for this configuration")
          developmentUrl = developmentServer
          frontend = `${developmentUrl}index.html`
          process.stdout.write(`Web hot reload: ${developmentUrl}\n`)
          break
        } catch (error) {
          if (quitting) return
          if (Date.now() >= deadline) throw new Error("Web development server unavailable; run bun run dev:web first", { cause: error })
          await new Promise(resolve => setTimeout(resolve, 100))
        }
      }
    }
    if (quitting) return
    const release = await desktopInstance(daemon.config, background, async (method) => {
      if (!["background", "open", "status", "restart"].includes(method)) throw new Error("Unknown desktop command")
      if (method === "open") menuAction("open")
      if (method === "restart") await daemon.restart()
      if (method !== "status") await connect()
      if (method === "restart") window?.webview.executeJavascript("location.reload()")
      return { pid: process.pid, windowVisible: window?.isVisible() ?? false, windowState: windowReadiness?.state, trayVisible: tray?.visible ?? false, backend: daemon.backend, frontend }
    })
    if (quitting) {
      await release?.()
      return
    }
    releaseInstance = release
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
