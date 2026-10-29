import type { ClientEvent, ClientRequest, DesktopConnection } from "@newsnext/application/transport"
import type { DesktopRPC } from "./rpc-schema.ts"
import { Electroview } from "electrobun/browser"
import { installConsoleSummaries } from "./console-output.ts"
import { externalUrl, openExternalLink } from "./navigation.ts"

declare const NEWSNEXT_DEV_CONSOLE: boolean

// Electrobun's dev console serializes object arguments recursively to stdout.
if (NEWSNEXT_DEV_CONSOLE) installConsoleSummaries(console)

// Keep shortcut-driven routes local; Electrobun still handles modified link clicks.
history.pushState = History.prototype.pushState.bind(history)
history.replaceState = History.prototype.replaceState.bind(history)

const listeners = new Set<(event: ClientEvent) => void>()
const pending = new Map<string, () => void>()
const view = new Electroview({
  rpc: Electroview.defineRPC<DesktopRPC>({
    maxRequestTime: Infinity,
    handlers: { messages: { event: (event) => {
      for (const listener of listeners) listener(event)
    } } },
  }),
})
const rpc = view.rpc!

const openExternal = (url: string): void => {
  void rpc.send.openExternal({ url })
}
const developmentUrl = location.protocol === "http:" ? `${location.origin}/` : undefined
// Bubble after application handlers so cancelled actions keep their meaning.
window.addEventListener("click", event => openExternalLink(event, openExternal, developmentUrl))
window.addEventListener("auxclick", event => openExternalLink(event, openExternal, developmentUrl))
const originalOpen = window.open
window.open = (url, target, features) => {
  const external = externalUrl(url?.toString())
  if (external) {
    openExternal(external)
    return null
  }
  return originalOpen.call(window, url, target, features)
}

function request(input: ClientRequest, signal?: AbortSignal): Promise<unknown> {
  signal?.throwIfAborted()
  const id = crypto.randomUUID()
  return new Promise((resolve, reject) => {
    const cancel = (): void => {
      void rpc.send.cancel({ id })
      reject(signal?.reason ?? new DOMException("Page closed", "AbortError"))
    }
    pending.set(id, cancel)
    signal?.addEventListener("abort", cancel, { once: true })
    void rpc.request.request({ id, input }).then((packet) => {
      // Electrobun's numeric request IDs restart when the document reloads.
      if (packet.id !== id) {
        reject(new Error("Desktop response belongs to a previous page"))
        return
      }
      const response = packet.response
      if ("error" in response) reject(Object.assign(new Error(response.error.message), response.error))
      else resolve(response.result)
    }, reject).finally(() => {
      pending.delete(id)
      signal?.removeEventListener("abort", cancel)
    })
  })
}

const target = window as Window & { __NEWSNEXT_DESKTOP__?: Promise<DesktopConnection> }
const connectionId = crypto.randomUUID()
target.__NEWSNEXT_DESKTOP__ = rpc.request.connect({ id: connectionId }).then((connection) => {
  if (connection.id !== connectionId) throw new Error("Desktop connection belongs to a previous page")
  return {
    ...connection,
    rendered: (error?: string) => rpc.request.rendered({ id: connectionId, error }),
    transport: {
      request,
      subscribe(listener: (event: ClientEvent) => void) {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
    },
  }
})
window.addEventListener("pagehide", () => {
  for (const cancel of pending.values()) cancel()
  listeners.clear()
})
