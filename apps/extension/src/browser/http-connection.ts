import { tabFetch } from "./tab-fetch"

export type BrowserCommand =
  | { type: "ready" | "icon", appIconColor: unknown }
  | { type: "heartbeat" }
  | { type: "cancel", id: string }
  | { type: "execute", id: string, deadline?: number, request: { name: string, input: Record<string, unknown> } }

const MAX_BODY_BYTES = 16 * 1024 * 1024
const HANDSHAKE_TIMEOUT_MS = 30_000
// The daemon sends a heartbeat every 15 seconds.
const STREAM_IDLE_MS = 45_000

/** Native Messaging supplies the one-use ticket; all browser operations use HTTP. */
export class BrowserHttpConnection {
  readonly #url: string
  readonly #controller = new AbortController()
  #token = ""
  #chunkBytes = 256 * 1024

  constructor(url: string) {
    const parsed = new URL(url)
    if (parsed.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(parsed.hostname) || parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash)
      throw new Error("Browser transport requires a loopback HTTP address")
    this.#url = parsed.origin
  }

  close(): void {
    this.#controller.abort()
  }

  start(ticket: string, receive: (message: BrowserCommand) => void, disconnected: (error: unknown) => void): Promise<void> {
    const ready = Promise.withResolvers<void>()
    const watchdog = new AbortController()
    const signal = AbortSignal.any([this.#controller.signal, watchdog.signal])
    let connected = false
    const expire = () => watchdog.abort(new Error(connected ? "Browser command stream timed out" : "Browser connection timed out"))
    let timer = setTimeout(expire, HANDSHAKE_TIMEOUT_MS)
    void this.#listen(ticket, signal, (message) => {
      if (message.type === "ready") {
        connected = true
        ready.resolve()
      }
      if (connected) {
        clearTimeout(timer)
        timer = setTimeout(expire, STREAM_IDLE_MS)
      }
      receive(message)
    }).catch((error: unknown) => {
      if (!connected) ready.reject(error)
      else if (!this.#controller.signal.aborted) disconnected(error)
    }).finally(() => clearTimeout(timer))
    return ready.promise
  }

  async #send(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers)
    headers.set("authorization", `Bearer ${this.#token}`)
    const response = await fetch(`${this.#url}${path}`, {
      ...init,
      headers,
      credentials: "omit",
      signal: init.signal ? AbortSignal.any([init.signal, this.#controller.signal]) : this.#controller.signal,
    })
    if (!response.ok) {
      const frame = await response.json().catch(() => null) as { error?: { message?: string } } | null
      throw new Error(frame?.error?.message ?? `Browser transport failed (${response.status})`)
    }
    return response
  }

  async rpc(method: string, params: unknown, signal?: AbortSignal): Promise<any> {
    const response = await this.#send("/api/browser/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ method, params }), signal })
    return (await response.json() as { result: unknown }).result
  }

  async reply(id: string, result: unknown, error?: unknown): Promise<void> {
    await this.#send("/api/browser/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(error === undefined ? { id, result } : { id, error: { code: "BROWSER_REQUEST_FAILED", message: error instanceof Error ? error.message : String(error) } }),
    })
  }

  async #listen(ticket: string, signal: AbortSignal, receive: (message: BrowserCommand) => void): Promise<void> {
    const bootstrap = await fetch(`${this.#url}/api/browser/session`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticket }),
      signal,
      credentials: "omit",
    })
    if (!bootstrap.ok) throw new Error("Browser authentication failed")
    const session = await bootstrap.json() as { token: string, chunkBytes: number }
    if (typeof session.token !== "string" || !session.token || !Number.isInteger(session.chunkBytes) || session.chunkBytes < 1 || session.chunkBytes > 1024 * 1024) throw new Error("Invalid browser session")
    this.#token = session.token
    this.#chunkBytes = session.chunkBytes
    const response = await this.#send("/api/browser/events", { signal })
    if (!response.body) throw new Error("Browser event stream is unavailable")
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffered = ""
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) throw new Error("Browser event stream ended")
        buffered += decoder.decode(value, { stream: true })
        if (buffered.length > 2 * 1024 * 1024) throw new Error("Browser command exceeds size limit")
        let end = buffered.indexOf("\n\n")
        while (end >= 0) {
          const frame = buffered.slice(0, end)
          buffered = buffered.slice(end + 2)
          const data = frame.split("\n").filter(line => line.startsWith("data: ")).map(line => line.slice(6)).join("\n")
          if (data) receive(JSON.parse(data) as BrowserCommand)
          end = buffered.indexOf("\n\n")
        }
      }
    } finally {
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
  }

  async fetch(id: string, input: Record<string, unknown>, signal: AbortSignal, deadline = Date.now() + 60_000): Promise<void> {
    const url = new URL(String(input.url))
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Invalid browser fetch URL")
    const path = `/api/browser/requests/${encodeURIComponent(id)}`
    let body: ArrayBuffer | undefined
    if (input.hasBody) body = await (await this.#send(`${path}/request-body`, { signal })).arrayBuffer()
    const init = {
      method: String(input.method),
      headers: input.headers as [string, string][],
      body,
      credentials: input.credentials as RequestCredentials,
      redirect: input.redirect as RequestRedirect,
      signal,
    }
    const response = typeof input.tabUrl === "string"
      ? await tabFetch(input.tabUrl, url, init, deadline, MAX_BODY_BYTES, signal)
      : await fetch(url, init)
    const reader = response.body?.getReader()
    let sequence = 0
    let bytes = 0
    try {
      if (Number(response.headers.get("content-length")) > MAX_BODY_BYTES) throw new Error("Browser response exceeds 16 MiB")
      await this.reply(id, { status: response.status, statusText: response.statusText, headers: [...response.headers], url: response.url })
      if (reader) {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          bytes += value.byteLength
          if (bytes > MAX_BODY_BYTES) throw new Error("Browser response exceeds 16 MiB")
          for (let offset = 0; offset < value.byteLength; offset += this.#chunkBytes) {
            await this.#send(`${path}/body`, {
              method: "POST",
              signal,
              headers: { "content-type": "application/octet-stream", "x-newsnext-sequence": String(sequence++) },
              body: value.slice(offset, offset + this.#chunkBytes),
            })
          }
        }
      }
      await this.#send(`${path}/body`, { method: "POST", signal, headers: { "content-type": "application/octet-stream", "x-newsnext-sequence": String(sequence), "x-newsnext-final": "1" } })
    } finally {
      await reader?.cancel().catch(() => {})
      reader?.releaseLock()
    }
  }
}
