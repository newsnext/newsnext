import type { ClientEvent, ClientRequest, ClientResponse } from "@newsnext/application/transport"
import type { ApplicationClient } from "../../cli/src/application-client.ts"
import { Buffer } from "node:buffer"
import { isWebServerChange } from "@newsnext/application/web-settings"
import { errorInfo } from "../../cli/src/errors.ts"

interface DesktopBackend {
  connect: () => Promise<string>
  client: Pick<ApplicationClient, "request" | "subscribe">
  token: string
}

/** A single renderer's requests and subscriptions, cleared on reload or close. */
export class ClientSession {
  private readonly daemon: DesktopBackend
  private readonly emit: (event: ClientEvent) => void
  private pending = new Map<string, AbortController>()
  private unsubscribe?: () => void
  private backend = ""
  private generation = 0

  constructor(daemon: DesktopBackend, emit: (event: ClientEvent) => void) {
    this.daemon = daemon
    this.emit = emit
  }

  async connect(): Promise<{ backend: string, token: string }> {
    this.dispose()
    const generation = this.generation
    const backend = await this.daemon.connect()
    if (generation !== this.generation) throw new Error("Desktop view changed while connecting")
    this.backend = backend
    this.unsubscribe = this.daemon.client.subscribe((event) => {
      if (isWebServerChange(event)) {
        const backend = new URL(this.backend)
        backend.port = String(event.payload.port)
        this.backend = backend.origin
      }
      this.emit(event)
    })
    return { backend, token: this.daemon.token }
  }

  async request({ id, input }: { id: string, input: ClientRequest }): Promise<ClientResponse> {
    const controller = new AbortController()
    let onAbort: (() => void) | undefined
    try {
      if (!this.backend) throw new Error("Desktop view is not connected")
      if (typeof id !== "string" || !id || id.length > 128 || this.pending.has(id)) throw new Error("Invalid desktop request ID")
      if (this.pending.size >= 256 || Buffer.byteLength(JSON.stringify(input)) > 1024 * 1024) throw new Error("Desktop request limit exceeded")
      this.pending.set(id, controller)
      const aborted = new Promise<never>((_resolve, reject) => {
        onAbort = () => reject(controller.signal.reason)
        controller.signal.addEventListener("abort", onAbort, { once: true })
      })
      const result = await Promise.race([
        this.daemon.client.request(input, { origin: this.backend, signal: controller.signal }),
        aborted,
      ])
      return { result }
    } catch (error) {
      return { error: errorInfo(error) }
    } finally {
      if (onAbort) controller.signal.removeEventListener("abort", onAbort)
      if (this.pending.get(id) === controller) this.pending.delete(id)
    }
  }

  cancel(id: string): void {
    this.pending.get(id)?.abort(new DOMException("Request canceled", "AbortError"))
  }

  dispose(): void {
    this.generation++
    this.backend = ""
    this.unsubscribe?.()
    this.unsubscribe = undefined
    for (const controller of this.pending.values()) controller.abort(new DOMException("Desktop view closed", "AbortError"))
    this.pending.clear()
  }
}
