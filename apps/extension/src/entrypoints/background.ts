import type { RadarPageParam } from "@newsnext/application/radar/matcher"
import type { RadarPageQuery } from "@newsnext/application/radar/page-query"
import type { SourceRequestRule, SourceSecretDefinition } from "@newsnext/sdk/models"
import { browser } from "@wxt-dev/browser"
import { defineBackground } from "wxt/utils/define-background"
import { NativeMessageChunkAssembler } from "../chunks"
import { configureRequestRules, readSessionSecrets } from "../environment"
import { readRadarPageParamValues, readRadarPageSelections } from "../radar"

type Port = ReturnType<typeof browser.runtime.connectNative>
let port: Port | undefined
let ready: Promise<void> | undefined
let resolveReady: (() => void) | undefined
let rejectReady: ((error: Error) => void) | undefined
let counter = 0
const pending = new Map<string, {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}>()
const active = new Map<string, AbortController>()
const chunks = new NativeMessageChunkAssembler(30000)
function reset(): void {
  port = undefined
  ready = undefined
  chunks.clear()
  rejectReady?.(new Error("Browser Worker disconnected"))
  resolveReady = undefined
  rejectReady = undefined
  for (const request of pending.values()) {
    clearTimeout(request.timer)
    request.reject(new Error("Browser Worker disconnected"))
  }
  pending.clear()
  for (const controller of active.values())
    controller.abort()
  active.clear()
  void browser.alarms.create("reconnect", { delayInMinutes: 0.5 })
}
async function connect(): Promise<void> {
  if (ready)
    return ready
  ready = new Promise((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })
  const connection = browser.runtime.connectNative(import.meta.env.DEV ? "app.newsnext.app.host.dev" : "app.newsnext.app.host")
  port = connection
  connection.onDisconnect.addListener(() => {
    if (port === connection)
      reset()
  })
  connection.onMessage.addListener((raw: unknown) => {
    void receive(connection, raw).catch((error) => {
      console.error(error)
      connection.disconnect()
      if (port === connection)
        reset()
    })
  })
  const stored = await browser.storage.local.get("workerId")
  const workerId = typeof stored.workerId === "string" ? stored.workerId : crypto.randomUUID()
  await browser.storage.local.set({ workerId })
  connection.postMessage({ type: "hello", protocolVersion: 41, worker: { id: workerId, browser: import.meta.env.BROWSER, extensionVersion: browser.runtime.getManifest().version }, workspace: { revision: 0, updatedAt: 0, boardOrder: [], boards: {}, liveCards: {}, liveWidgets: {}, settings: "" } })
  return ready
}
async function receive(connection: Port, raw: unknown): Promise<void> {
  const assembly = chunks.accept(raw)
  if (!assembly.complete)
    return
  const value = assembly.value as {
    type?: string
    message?: Record<string, unknown>
    messageText?: string
  }
  if (value.type === "ready") {
    resolveReady?.()
    void refreshBadge()
    return
  }
  if (value.type === "error")
    throw new Error("Native host initialization failed")
  if (value.type !== "rpc" || !value.message)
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
  if (name === "worker.rules") {
    await configureRequestRules(input.rules as SourceRequestRule[])
    return null
  }
  if (name === "worker.secrets")
    return readSessionSecrets(input.definitions as SourceSecretDefinition[])
  if (name === "worker.radar") {
    return { pageSelections: await readRadarPageSelections(Number(input.tabId), input.pageQueries as RadarPageQuery[]), pageParamValues: await readRadarPageParamValues(Number(input.tabId), String(input.url), input.pageParams as RadarPageParam[]) }
  }
  if (name !== "worker.fetch")
    throw new Error("Unsupported browser operation")
  const url = new URL(String(input.url))
  if (!["http:", "https:"].includes(url.protocol))
    throw new Error("Only HTTP requests are allowed")
  if (!await browser.permissions.contains({ origins: [`${url.protocol}//${url.hostname}/*`] }))
    throw new Error(`Authorize ${url.origin} in the extension popup`)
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
}): Promise<unknown> {
  await Promise.race([connect(), new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Install and start the NewsNext App native host")), 10000))])
  const id = `popup-${++counter}`
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error("Popup initialization timed out"))
    }, 15000)
    pending.set(id, { resolve, reject, timer })
    port!.postMessage({ type: "rpc", message: { jsonrpc: "2.0", id, method, params: input } })
  })
}
async function refreshBadge(): Promise<void> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
  if (tab?.id === undefined)
    return
  let count = 0
  if (tab.url && /^https?:/.test(tab.url)) {
    try {
      count = (await hostCall("worker.badge", { tabId: tab.id, url: tab.url, title: tab.title }) as {
        count: number
      }).count
    } catch { /* The daemon may be offline. */ }
  }
  await browser.action.setBadgeText({ tabId: tab.id, text: count ? String(count) : "" })
  if (count)
    await browser.action.setBadgeBackgroundColor({ tabId: tab.id, color: "#ef4444" })
}
export default defineBackground(() => {
  browser.tabs.onActivated.addListener(() => {
    void refreshBadge()
  })
  browser.tabs.onUpdated.addListener((_id, change) => {
    if (change.url || change.title || change.status === "complete")
      void refreshBadge()
  })
  browser.alarms.onAlarm.addListener(() => {
    void connect().catch(console.error)
  })
  browser.runtime.onMessage.addListener((message: unknown, sender) => {
    if (sender.id !== browser.runtime.id || sender.url?.split("?")[0] !== browser.runtime.getURL("/popup.html"))
      return undefined
    const input = message as {
      type: string
      context: {
        tabId: number
        url: string
        title?: string
      }
    }
    return input.type === "popup" ? hostCall("worker.popup", input.context) : undefined
  })
  void connect().catch(console.error)
})
