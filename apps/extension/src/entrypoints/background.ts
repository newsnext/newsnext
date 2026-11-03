import type { RadarPageParam } from "@newsnext/application/radar/matcher"
import type { RadarPageQuery } from "@newsnext/application/radar/page-query"
import type { DiscoveredRssFeed } from "@newsnext/application/radar/rss"
import type { FeedRequestRule, FeedSecretDefinition } from "@newsnext/sdk/models"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { PROTOCOL_VERSION } from "@newsnext/internal-contracts/protocol-version"
import { browser } from "@wxt-dev/browser"
import { defineBackground } from "wxt/utils/define-background"
import { NativeMessageChunkAssembler } from "../chunks"
import { configureRequestRules, readSessionSecrets } from "../environment"
import { readRadarPageParamValues, readRadarPageSelections } from "../radar"
import { readPageFeeds } from "../rss-discovery"

type Port = ReturnType<typeof browser.runtime.connectNative>
let port: Port | undefined
let ready: ReturnType<typeof Promise.withResolvers<void>> | undefined
let reconnectTimer: ReturnType<typeof setTimeout> | undefined
let reconnectDelay = 0
let counter = 0
let badgeRevision = 0
const pending = new Map<string, {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}>()
const active = new Map<string, AbortController>()
const chunks = new NativeMessageChunkAssembler(30000)
function reset(error = new Error("Browser disconnected")): void {
  port = undefined
  ready?.reject(error)
  ready = undefined
  chunks.clear()
  for (const request of pending.values()) {
    clearTimeout(request.timer)
    request.reject(error)
  }
  pending.clear()
  for (const controller of active.values())
    controller.abort()
  active.clear()
  clearTimeout(reconnectTimer)
  reconnectTimer = setTimeout(() => {
    void connect().catch(console.error)
  }, reconnectDelay)
  reconnectDelay = reconnectDelay === 0 ? 250 : Math.min(reconnectDelay * 2, 30000)
  // Alarms survive suspension of the extension service worker.
  void browser.alarms.create("reconnect", { delayInMinutes: 0.5 })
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
  const connection = browser.runtime.connectNative(appEnvironment(!import.meta.env.DEV).nativeHost)
  port = connection
  connection.onDisconnect.addListener(() => {
    if (port === connection)
      reset()
  })
  connection.onMessage.addListener((raw: unknown) => {
    void receive(connection, raw).catch((error) => {
      console.error(error)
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
  if (port !== connection)
    return
  const assembly = chunks.accept(raw)
  if (!assembly.complete)
    return
  const value = assembly.value as {
    type?: string
    message?: Record<string, unknown> | string
  }
  if (value.type === "ready") {
    reconnectDelay = 0
    void browser.alarms.clear("reconnect")
    ready?.resolve()
    void refreshBadge()
    return
  }
  if (value.type === "error")
    throw new Error(typeof value.message === "string" ? value.message : "Native host initialization failed")
  if (value.type !== "rpc" || !value.message || typeof value.message !== "object")
    return
  const message = value.message
  if (message.method === "$/cancelRequest") {
    active.get(String((message.params as {
      id?: unknown
    })?.id))?.abort()
    return
  }
  const request = pending.get(String(message.id))
  if (!message.method && request) {
    clearTimeout(request.timer)
    pending.delete(String(message.id))
    if (message.error) {
      request.reject(new Error(String((message.error as {
        message?: unknown
      }).message)))
    } else {
      request.resolve(message.result)
    }
    return
  }
  if (message.method !== "execute" || typeof message.id !== "string")
    return
  const id = message.id
  const controller = new AbortController()
  active.set(id, controller)
  try {
    const command = (message.params as {
      request: {
        name: string
        input: Record<string, unknown>
      }
    }).request
    const result = await execute(command.name, command.input, controller.signal)
    connection.postMessage({ type: "rpc", message: { jsonrpc: "2.0", id, result } })
  } catch (error) {
    connection.postMessage({ type: "rpc", message: { jsonrpc: "2.0", id, error: { code: -32000, message: String(error), data: { code: "BROWSER_REQUEST_FAILED", message: String(error) } } } })
  } finally {
    active.delete(id)
  }
}
async function execute(name: string, input: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  if (name === "browser.rules") {
    await configureRequestRules(input.rules as FeedRequestRule[])
    return null
  }
  if (name === "browser.secrets")
    return readSessionSecrets(input.definitions as FeedSecretDefinition[])
  if (name === "browser.radar") {
    const [pageSelections, pageParamValues, pageFeeds] = await Promise.all([
      readRadarPageSelections(Number(input.tabId), input.pageQueries as RadarPageQuery[]),
      readRadarPageParamValues(Number(input.tabId), String(input.url), input.pageParams as RadarPageParam[]),
      input.discoverFeeds ? readPageFeeds(Number(input.tabId), String(input.url)) : Promise.resolve([]),
    ])
    return { pageSelections, pageParamValues, pageFeeds }
  }
  if (name !== "browser.fetch")
    throw new Error("Unsupported browser operation")
  const url = new URL(String(input.url))
  if (!["http:", "https:"].includes(url.protocol))
    throw new Error("Only HTTP requests are allowed")
  const body = typeof input.body === "string" ? Uint8Array.from(atob(input.body), c => c.charCodeAt(0)) : undefined
  const response = await fetch(url, { method: String(input.method), headers: input.headers as [
    string,
    string,
  ][], body, credentials: input.credentials as RequestCredentials, redirect: input.redirect as RequestRedirect, signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]) })
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.length > 16 * 1024 * 1024)
    throw new Error("Browser response exceeds 16 MiB")
  let binary = ""
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return { body: btoa(binary), status: response.status, statusText: response.statusText, headers: [...response.headers], url: response.url }
}
async function hostCall(method: string, input: {
  tabId: number
  url: string
  title?: string
  pageFeeds?: DiscoveredRssFeed[]
}): Promise<unknown> {
  await Promise.race([connect(), new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Open NewsNext to connect")), 10000))])
  const id = `browser-${++counter}`
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error("Radar request timed out"))
    }, 15000)
    pending.set(id, { resolve, reject, timer })
    port!.postMessage({ type: "rpc", message: { jsonrpc: "2.0", id, method, params: input } })
  })
}
async function refreshBadge(): Promise<void> {
  const revision = ++badgeRevision
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
  if (tab?.id === undefined)
    return
  let count = 0
  if (tab.url && /^https?:/.test(tab.url)) {
    try {
      const pageFeeds = await readPageFeeds(tab.id, tab.url)
      count = (await hostCall("browser.badge", { tabId: tab.id, url: tab.url, title: tab.title, pageFeeds }) as {
        count: number
      }).count
    } catch { /* The daemon may be offline. */ }
  }
  if (revision !== badgeRevision) return
  await browser.action.setBadgeText({ tabId: tab.id, text: count ? String(count) : "" })
  if (count)
    await browser.action.setBadgeBackgroundColor({ tabId: tab.id, color: "#ef4444" })
}
export default defineBackground(() => {
  browser.runtime.onStartup.addListener(() => {
    void connect().catch(console.error)
  })
  browser.tabs.onActivated.addListener(() => {
    void refreshBadge()
  })
  browser.tabs.onUpdated.addListener((_id, change) => {
    if (change.url || change.title || change.status === "complete")
      void refreshBadge()
  })
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === "reconnect")
      void connect().catch(console.error)
  })
  browser.action.onClicked.addListener((tab) => {
    if (tab.id === undefined) return
    void hostCall("browser.openRadar", { tabId: tab.id, url: tab.url ?? "about:blank", title: tab.title })
      .then(() => browser.action.setTitle({ tabId: tab.id, title: browser.runtime.getManifest().name }))
      .catch(async (error: unknown) => {
        console.error(error)
        await browser.action.setTitle({ tabId: tab.id, title: `${String(error)}. Open NewsNext and try again.` })
        await browser.action.setBadgeText({ tabId: tab.id, text: "!" })
        await browser.action.setBadgeBackgroundColor({ tabId: tab.id, color: "#ef4444" })
      })
  })
  void connect().catch(console.error)
})
