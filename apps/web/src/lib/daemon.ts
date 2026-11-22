import type { ApplicationState } from "@newsnext/application/transport"
import type { RPCMethod } from "@newsnext/internal-contracts/rpc"
import { isDesktop } from "./desktop/index"

interface DaemonEvent {
  name: string
  payload: unknown
}

export const daemonEvents = new EventTarget()
let desktopSessionToken = ""
let backend = ""
let deepLinkScheme: "newsnext" | "newsnext-dev" | undefined
export function setDaemonDeepLinkScheme(value: unknown): void {
  if (value !== "newsnext" && value !== "newsnext-dev")
    throw new Error("Invalid NewsNext app scheme")
  deepLinkScheme = value
}
export function getDaemonDeepLinkScheme(): "newsnext" | "newsnext-dev" {
  if (!deepLinkScheme)
    throw new Error("NewsNext app identity is unavailable")
  return deepLinkScheme
}
export const BACKEND_STORAGE_KEY = "newsnext-backend"
export function normalizeBackend(value: string): string {
  const url = new URL(value.trim())
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.pathname !== "/" || url.search || url.hash)
    throw new Error("Enter an HTTP or HTTPS server address without a path or credentials")
  return url.origin
}
export function setDaemonBackend(value: string): void {
  backend = value ? normalizeBackend(value) : ""
  desktopSessionToken = ""
  deepLinkScheme = undefined
}
export function getDaemonBackend(): string {
  return backend || location.origin
}
export function selectDaemonBackend(): void {
  const url = new URL("/", location.origin)
  url.searchParams.set("connect", "1")
  location.assign(url.href)
}
// The daemon sends a heartbeat every 20 seconds when no events are queued.
const EVENT_STREAM_IDLE_MS = 60_000
let eventsConnected = false
export function setDesktopSessionToken(value: string): void {
  desktopSessionToken = value
}
export async function daemonFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  if (desktopSessionToken)
    headers.set("Authorization", `Bearer ${desktopSessionToken}`)
  else
    headers.delete("Authorization")
  headers.set("X-NewsNext-Client", "web")
  return fetch(backend ? new URL(path, backend).href : path, { ...init, headers, credentials: "omit" })
}
export async function daemonCall<T = unknown>(method: RPCMethod, params: unknown = {}, signal?: AbortSignal): Promise<T> {
  return daemonRequest<T>("/api/rpc", { method, params }, signal)
}
export async function daemonWidget(input: Record<string, unknown>, signal?: AbortSignal): Promise<unknown[]> {
  return daemonRequest<unknown[]>("/api/widget", input, signal)
}
async function daemonRequest<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted()
  const response = await daemonFetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal })
  const frame = await response.json() as {
    result: T
    state?: ApplicationState
    error?: {
      message: string
      code?: string
      loginUrl?: string
    }
  }
  if (!response.ok || frame.error)
    throw Object.assign(new Error(frame.error?.message ?? `HTTP ${response.status}`), { code: frame.error?.code, loginUrl: frame.error?.loginUrl })
  if (frame.state)
    dispatchDaemonEvent({ name: "state", payload: frame.state })
  return frame.result
}
function dispatchDaemonEvent(event: DaemonEvent): void {
  if (event.name === "daemon.webServerChanged") {
    const port = (event.payload as { port?: unknown } | null)?.port
    if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535)
      return
    if (isDesktop()) {
      location.reload()
    } else {
      const next = new URL(getDaemonBackend())
      const servedByBackend = next.origin === location.origin
      next.port = String(port)
      if (!servedByBackend || localStorage.getItem(BACKEND_STORAGE_KEY))
        localStorage.setItem(BACKEND_STORAGE_KEY, next.origin)
      if (servedByBackend) {
        const page = new URL(location.href)
        page.port = String(port)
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
  const controller = new AbortController()
  const run = async (): Promise<void> => {
    while (!controller.signal.aborted) {
      const attempt = new AbortController()
      const signal = AbortSignal.any([controller.signal, attempt.signal])
      let idleTimer: ReturnType<typeof setTimeout> | undefined
      const resetIdleTimer = () => {
        clearTimeout(idleTimer)
        idleTimer = setTimeout(() => attempt.abort(), EVENT_STREAM_IDLE_MS)
      }
      try {
        resetIdleTimer()
        const response = await daemonFetch("/api/events", { signal })
        signal.throwIfAborted()
        if (!response.ok || !response.body)
          throw new Error("Daemon event connection failed")
        daemonEvents.dispatchEvent(new Event("reconnected"))
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ""
        while (!signal.aborted) {
          const readResult = await reader.read()
          if (readResult.done || signal.aborted)
            break
          resetIdleTimer()
          buffer += decoder.decode(readResult.value, { stream: true })
          let boundary: number
          while (buffer.includes("\n\n")) {
            boundary = buffer.indexOf("\n\n")
            const message = buffer.slice(0, boundary)
            buffer = buffer.slice(boundary + 2)
            if (!message.startsWith("data: "))
              continue
            dispatchDaemonEvent(JSON.parse(message.slice(6)) as DaemonEvent)
          }
        }
      } catch (error) {
        if (!signal.aborted)
          console.error(error)
      } finally {
        clearTimeout(idleTimer)
        attempt.abort()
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
