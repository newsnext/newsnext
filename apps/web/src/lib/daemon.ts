import type { ClientEvent, ClientRequest, ClientTransport } from "@newsnext/application/transport"

import { POPUP_RECONNECT } from "@newsnext/application/popup"
import { isWebServerChange } from "@newsnext/application/web-settings"
import { isDesktop } from "./desktop"
import { isExtensionPopup } from "./popup"

export const daemonEvents = new EventTarget()
let token = ""
let backend = ""
let transport: ClientTransport | undefined
export const BACKEND_STORAGE_KEY = "newsnext-backend"

export function normalizeBackend(value: string): string {
  const url = new URL(value.trim())
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.pathname !== "/" || url.search || url.hash)
    throw new Error("Enter an HTTP or HTTPS server address without a path or credentials")
  return url.origin
}

export function setDaemonBackend(value: string): void {
  backend = value ? normalizeBackend(value) : ""
  token = ""
  transport = undefined
}

export function setDaemonTransport(value: ClientTransport): void {
  transport = value
}

export function getDaemonBackend(): string {
  return backend || location.origin
}

export function daemonSessionKey(): string {
  return `newsnext-session:${getDaemonBackend()}`
}

export function selectDaemonBackend(): void {
  const url = new URL("/", location.origin)
  url.searchParams.set("connect", "1")
  location.assign(url.href)
}
let eventsConnected = false
export function setDaemonToken(value: string): void {
  token = value
}
export async function daemonFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  if (token) headers.set("Authorization", `Bearer ${token}`)
  else headers.delete("Authorization")
  headers.set("X-NewsNext-Client", "web")
  return fetch(backend ? new URL(path, backend).href : path, { ...init, headers, credentials: "omit" })
}
export async function daemonCall<T = unknown>(method: string, params: unknown = {}, signal?: AbortSignal): Promise<T> {
  return daemonRequest<T>({ type: "call", method, params }, signal)
}
export async function daemonInsight(input: Record<string, unknown>, signal?: AbortSignal): Promise<unknown[]> {
  return daemonRequest<unknown[]>({ type: "insight", input }, signal)
}
async function daemonRequest<T>(input: ClientRequest, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted()
  if (transport) return await transport.request(input, signal) as T
  const path = input.type === "call" ? "/api/rpc" : "/api/insight"
  const body = input.type === "call" ? { method: input.method, params: input.params } : input.input
  const response = await daemonFetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal })
  if (response.status === 401) {
    sessionStorage.removeItem(daemonSessionKey())
    window.location.reload()
    throw new Error("Sign in to NewsNext")
  }
  const frame = await response.json() as {
    result: T
    error?: {
      message: string
      code?: string
      loginUrl?: string
    }
  }
  if (!response.ok || frame.error)
    throw Object.assign(new Error(frame.error?.message ?? `HTTP ${response.status}`), { code: frame.error?.code, loginUrl: frame.error?.loginUrl })
  return frame.result
}
function dispatchDaemonEvent(event: ClientEvent): void {
  if (isWebServerChange(event)) {
    if (isDesktop()) {
      location.reload()
    } else if (isExtensionPopup()) {
      window.parent.postMessage({ type: POPUP_RECONNECT }, "*")
    } else {
      const next = new URL(getDaemonBackend())
      const servedByBackend = next.origin === location.origin
      next.port = String(event.payload.port)
      if (!servedByBackend || localStorage.getItem(BACKEND_STORAGE_KEY))
        localStorage.setItem(BACKEND_STORAGE_KEY, next.origin)
      if (servedByBackend) {
        const page = new URL(location.href)
        page.port = String(event.payload.port)
        location.replace(page.href)
      } else {
        location.reload()
      }
    }
    return
  }
  daemonEvents.dispatchEvent(new CustomEvent(event.name, { detail: event.payload }))
}

export function connectDaemonEvents(): void {
  if (eventsConnected)
    return
  eventsConnected = true
  if (transport) {
    const unsubscribe = transport.subscribe(dispatchDaemonEvent)
    daemonEvents.dispatchEvent(new Event("reconnected"))
    window.addEventListener("pagehide", () => {
      unsubscribe()
      eventsConnected = false
      window.addEventListener("pageshow", connectDaemonEvents, { once: true })
    }, { once: true })
    return
  }
  const controller = new AbortController()
  const run = async (): Promise<void> => {
    while (!controller.signal.aborted) {
      try {
        const response = await daemonFetch("/api/events", { signal: controller.signal })
        if (!response.ok || !response.body)
          throw new Error("Daemon event connection failed")
        daemonEvents.dispatchEvent(new Event("reconnected"))
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ""
        while (!controller.signal.aborted) {
          const { value, done } = await reader.read()
          if (done)
            break
          buffer += decoder.decode(value, { stream: true })
          let boundary: number
          while (buffer.includes("\n\n")) {
            boundary = buffer.indexOf("\n\n")
            const message = buffer.slice(0, boundary)
            buffer = buffer.slice(boundary + 2)
            if (!message.startsWith("data: "))
              continue
            const event = JSON.parse(message.slice(6)) as {
              name: string
              payload: unknown
            }
            dispatchDaemonEvent(event)
          }
        }
      } catch (error) {
        if (!controller.signal.aborted)
          console.error(error)
      }
      if (!controller.signal.aborted) {
        daemonEvents.dispatchEvent(new Event("disconnected"))
        await new Promise(resolve => setTimeout(resolve, 2000))
      }
    }
  }
  void run()
  window.addEventListener("pagehide", () => {
    controller.abort()
    eventsConnected = false
    window.addEventListener("pageshow", connectDaemonEvents, { once: true })
  }, { once: true })
}
