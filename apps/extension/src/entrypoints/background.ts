import type { RadarPageParam } from "@newsnext/application/radar/matcher"
import type { RadarPageQuery } from "@newsnext/application/radar/page-query"
import type { FeedSecretDefinition } from "@newsnext/sdk/models"
import type { BrowserCommand } from "../browser/http-connection"
import type { PageSelector } from "../browser/page-reader"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { parseHostMessage } from "@newsnext/internal-contracts/native-protocol"
import { PROTOCOL_VERSION } from "@newsnext/internal-contracts/protocol-version"
import { browser } from "@wxt-dev/browser"
import { defineBackground } from "wxt/utils/define-background"
import { BrowserHttpConnection } from "../browser/http-connection"
import { localWebURL } from "../browser/loopback-address"
import { identifyBrowserPage } from "../browser/page-identity"
import { openLogin, readPage } from "../browser/page-reader"
import { configureRequestRules } from "../browser/request-rules"
import { accessSourceSecrets } from "../browser/source-secrets"
import { expireRequestTabAlarm, forgetRequestTab } from "../browser/tab-fetch"
import { ToolbarAppearance } from "../browser/toolbar-appearance"
import { openRadarTab } from "../radar/open-radar"
import { readRadarPageParamValues, readRadarPageSelections } from "../radar/page-inspection"

const openNewsNextMenuId = "open-newsnext"
type Port = ReturnType<typeof browser.runtime.connectNative>
let port: Port | undefined
let ready: ReturnType<typeof Promise.withResolvers<void>> | undefined
let reconnectTimer: ReturnType<typeof setTimeout> | undefined
let reconnectDelay = 0
let http: BrowserHttpConnection | undefined
let badgeRevision = 0
const toolbarAppearance = new ToolbarAppearance()
const active = new Map<string, AbortController>()
function reset(error = new Error("Browser disconnected")): void {
  port = undefined
  ready?.reject(error)
  ready = undefined
  http?.close()
  http = undefined
  for (const controller of active.values())
    controller.abort()
  active.clear()
  clearTimeout(reconnectTimer)
  reconnectTimer = setTimeout(connectInBackground, reconnectDelay)
  reconnectDelay = reconnectDelay === 0 ? 250 : Math.min(reconnectDelay * 2, 30000)
  // Alarms survive suspension of the extension service worker.
  void browser.alarms.create("reconnect", { delayInMinutes: 0.5 })
}
function connectInBackground(): void {
  if (ready) return
  void connect().catch((error) => {
    // A stopped server is expected during automatic retries.
    if (error instanceof Error && error.cause === "TIMEOUT") return
    console.error(error)
  })
}
async function connect(): Promise<void> {
  if (ready)
    return ready.promise
  clearTimeout(reconnectTimer)
  reconnectTimer = undefined
  const connecting = Promise.withResolvers<void>()
  ready = connecting
  void initializeConnection().catch((error) => {
    if (ready !== connecting)
      return
    const connection = port
    reset(error instanceof Error ? error : new Error(String(error)))
    connection?.disconnect()
  })
  return connecting.promise
}
async function initializeConnection(): Promise<void> {
  await configureRequestRules([])
  const connection = browser.runtime.connectNative(appEnvironment(!import.meta.env.DEV).nativeHost)
  port = connection
  connection.onDisconnect.addListener(() => {
    if (port === connection)
      reset()
  })
  connection.onMessage.addListener((raw: unknown) => {
    void receive(connection, raw).catch((error) => {
      if (port === connection)
        reset(error instanceof Error ? error : new Error(String(error)))
      connection.disconnect()
    })
  })
  const stored = await browser.storage.local.get("browserId")
  if (port !== connection)
    return
  const browserId = typeof stored.browserId === "string" ? stored.browserId : crypto.randomUUID()
  if (typeof stored.browserId !== "string")
    await browser.storage.local.set({ browserId })
  if (port !== connection)
    return
  connection.postMessage({ type: "hello", protocolVersion: PROTOCOL_VERSION, browser: { id: browserId, browser: import.meta.env.BROWSER, extensionVersion: browser.runtime.getManifest().version } })
}
async function receive(connection: Port, raw: unknown): Promise<void> {
  if (port !== connection) return
  const value = parseHostMessage(raw)
  if (value.type === "error") throw new Error(value.message, { cause: value.code })
  if (value.protocolVersion !== PROTOCOL_VERSION) throw new Error("Reload the NewsNext extension and App")
  const transport = new BrowserHttpConnection(value.url)
  http = transport
  await transport.start(value.ticket, (message) => {
    void receiveCommand(transport, message)
  }, (error) => {
    if (http !== transport) return
    reset(error instanceof Error ? error : new Error(String(error)))
    connection.disconnect()
  })
  if (port !== connection) {
    transport.close()
    return
  }
  reconnectDelay = 0
  void browser.alarms.clear("reconnect")
  ready?.resolve()
  void refreshBadge()
}
async function receiveCommand(transport: BrowserHttpConnection, message: BrowserCommand): Promise<void> {
  if (http !== transport) return
  if (message.type === "ready" || message.type === "icon") {
    await toolbarAppearance.update(message.appIconColor).catch(console.error)
    return
  }
  if (message.type !== "execute" && message.type !== "cancel") return
  if (!message.id) return
  const id = message.id
  if (message.type === "cancel") {
    active.get(id)?.abort()
    return
  }
  if (!message.request || (message.deadline !== undefined && !Number.isFinite(message.deadline))) return
  if (active.has(id)) return
  const controller = new AbortController()
  active.set(id, controller)
  const deadline = Math.min(Date.now() + 600000, message.deadline ?? Date.now() + 60000)
  const timer = setTimeout(() => controller.abort(), Math.max(1, deadline - Date.now()))
  try {
    if (message.request.name === "browser.fetch") {
      await transport.fetch(id, message.request.input, controller.signal, deadline)
    } else {
      const result = await execute(message.request.name, message.request.input, controller.signal)
      await transport.reply(id, result)
    }
  } catch (error) {
    if (!controller.signal.aborted) await transport.reply(id, null, error).catch(() => {})
  } finally {
    clearTimeout(timer)
    active.delete(id)
  }
}
async function execute(name: string, input: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  if (name === "browser.openLogin") return openLogin(String(input.url), signal)
  if (name === "browser.readPage") return readPage(String(input.url), input.selectors as PageSelector[], signal)
  if (name === "browser.identify")
    return identifyBrowserPage(input, signal)
  if (name === "browser.rules") {
    await configureRequestRules(input.rules as Parameters<typeof configureRequestRules>[0])
    return null
  }
  if (name === "browser.secrets")
    return accessSourceSecrets({
      scope: String(input.scope),
      definitions: input.definitions as FeedSecretDefinition[],
      updates: input.updates as Record<string, string> | undefined,
      rejected: input.rejected as Record<string, string> | undefined,
      tabUrls: input.tabUrls as Record<string, string> | undefined,
    }, signal)
  if (name === "browser.radar") {
    const [pageSelections, pageParamValues] = await Promise.all([
      readRadarPageSelections(Number(input.tabId), input.pageQueries as RadarPageQuery[]),
      readRadarPageParamValues(Number(input.tabId), String(input.url), input.pageParams as RadarPageParam[]),
    ])
    return { pageSelections, pageParamValues }
  }
  throw new Error("Unsupported browser operation")
}

async function hostCall(method: string, input: Record<string, unknown> = {}): Promise<unknown> {
  await Promise.race([connect(), new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Open NewsNext to connect")), 10000))])
  if (!http) throw new Error("Browser transport is disconnected")
  return http.rpc(method, input, AbortSignal.timeout(15000))
}
async function refreshBadge(): Promise<void> {
  const revision = ++badgeRevision
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
  if (tab?.id === undefined)
    return
  let count = 0
  if (tab.url && /^https?:/.test(tab.url)) {
    try {
      count = (await hostCall("browser.badge", { tabId: tab.id, url: tab.url, title: tab.title }) as {
        count: number
      }).count
    } catch { /* The daemon may be offline. */ }
  }
  if (revision !== badgeRevision) return
  await browser.action.setBadgeText({ tabId: tab.id, text: count ? String(count) : "" })
}
async function openNewsNext(): Promise<void> {
  const result = await hostCall("browser.webAddress") as { url?: unknown } | null
  await browser.tabs.create({ url: localWebURL(result?.url).origin })
}
async function reportActionError(error: unknown, tabId?: number): Promise<void> {
  console.error(error)
  await browser.action.setTitle({ tabId, title: `${String(error)}. Open NewsNext and try again.` })
  await browser.action.setBadgeText({ tabId, text: "!" })
}
export default defineBackground(() => {
  browser.runtime.onInstalled.addListener(() => {
    void browser.contextMenus.remove(openNewsNextMenuId).catch(() => {}).then(() => {
      browser.contextMenus.create({
        id: openNewsNextMenuId,
        title: browser.i18n.getMessage("openNewsNext"),
        contexts: ["action"],
      }, () => {
        if (browser.runtime.lastError)
          console.error(browser.runtime.lastError.message)
      })
    })
  })
  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === openNewsNextMenuId)
      void openNewsNext().catch(error => reportActionError(error, tab?.id))
  })
  browser.runtime.onStartup.addListener(() => {
    connectInBackground()
  })
  browser.tabs.onActivated.addListener(({ tabId }) => {
    void forgetRequestTab(tabId).catch(console.error)
    void refreshBadge()
  })
  browser.tabs.onRemoved.addListener((tabId) => {
    void forgetRequestTab(tabId).catch(console.error)
  })
  browser.tabs.onUpdated.addListener((id, change) => {
    if (change.pinned) void forgetRequestTab(id).catch(console.error)
    if (change.url || change.title || change.status === "complete")
      void refreshBadge()
  })
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === "reconnect")
      connectInBackground()
    else
      void expireRequestTabAlarm(alarm.name).catch(console.error)
  })
  browser.action.onClicked.addListener((tab) => {
    if (tab.id === undefined) return
    void hostCall("browser.openRadar", { tabId: tab.id, url: tab.url ?? "about:blank", title: tab.title })
      .then(openRadarTab)
      .then(() => browser.action.setTitle({ tabId: tab.id, title: browser.runtime.getManifest().name }))
      .catch(error => reportActionError(error, tab.id))
  })
  connectInBackground()
})
