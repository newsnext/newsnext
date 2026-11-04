import type { BrowserOperation, HostToExtension } from "@newsnext/internal-contracts/native-protocol"
import type { BrowserConnection, BrowserConnectionsStatus } from "@newsnext/sdk/models"
import type { Config } from "./config.ts"
import type { Logs } from "./logs.ts"
import type { CallOptions, Context, RpcPeer } from "./rpc.ts"
import { randomUUID } from "node:crypto"
import { EventEmitter } from "node:events"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { parseBrowserIdentityRequest } from "@newsnext/application/browser-identity"
import { browserOperationSchema, browserRegisterSchema, parseHostMessage, parseNativeValue } from "@newsnext/internal-contracts/native-protocol"
import { browserSchema } from "@newsnext/sdk/models"
import { DAEMON_VERSION, PROTOCOL_VERSION } from "./config.ts"
import { AppError } from "./errors.ts"

interface Client { browser: BrowserConnection, peer: RpcPeer }
interface Selection { browser: BrowserConnection | null, revision: string }
/** A captured connection prevents a Feed from silently moving to another browser. */
export interface BrowserLease { id: string | null, revision: string, client: Client | undefined, signal: AbortSignal, used: boolean }
export class BrowserConnections extends EventEmitter {
  readonly clients = new Map<string, Client>()
  private selection: Selection = { browser: null, revision: randomUUID() }
  private controller = new AbortController()
  private queue: Promise<unknown> = Promise.resolve()
  private closing = false
  private readonly config: Config
  private readonly logs: Logs
  constructor(config: Config, logs: Logs) {
    super()
    this.config = config
    this.logs = logs
  }

  async start() {
    try {
      const value = JSON.parse(await readFile(join(this.config.root, "runtime", "browser.json"), "utf8")) as Selection
      if (typeof value.revision !== "string" || !value.revision) throw new Error("Invalid browser selection")
      this.selection = { browser: value.browser === null ? null : parseNativeValue(browserSchema, value.browser), revision: value.revision }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
  }

  status(): BrowserConnectionsStatus {
    const browsers = [...this.clients.values()].map(client => ({ ...client.browser, connected: true }))
    const selected = this.selection.browser
    if (selected && !this.clients.has(selected.id)) browsers.push({ ...selected, connected: false })
    return { browsers: browsers.sort((a, b) => a.id.localeCompare(b.id)), selectedBrowserId: selected?.id ?? null, revision: this.selection.revision, readonly: this.config.readonly }
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const task = this.queue.then(operation)
    this.queue = task.catch(() => undefined)
    return task
  }

  private async updateSelection(browser: BrowserConnection) {
    const next: Selection = { browser, revision: randomUUID() }
    if (!this.config.readonly) {
      const path = join(this.config.root, "runtime", "browser.json")
      await mkdir(join(this.config.root, "runtime"), { recursive: true })
      await writeFile(`${path}.tmp`, `${JSON.stringify(next)}\n`, { mode: 0o600 })
      await rename(`${path}.tmp`, path)
    }
    this.controller.abort()
    this.controller = new AbortController()
    this.selection = next
    this.emit("selectionChanged")
    this.emit("changed")
  }

  private connected(client: Client | undefined): client is Client {
    return Boolean(client && !client.peer.socket.destroyed && !client.peer.socket.readableEnded)
  }

  /** Keep the current connection; first connected remaining browser is the fallback. */
  private ensureSelected() {
    return this.enqueue(async () => {
      if (this.closing) return
      const id = this.selection.browser?.id
      if (id && this.connected(this.clients.get(id))) return
      const fallback = [...this.clients.values()].find(client => this.connected(client))
      if (fallback) await this.updateSelection(fallback.browser)
    })
  }

  async select(id: unknown) {
    return this.enqueue(async () => {
      if (this.closing) throw new AppError("DAEMON_STOPPING", "Browser connections are closing")
      if (this.config.readonly) throw new AppError("READ_ONLY", "Browser selection is read-only")
      if (typeof id !== "string" || !id) throw new AppError("INVALID_PARAMS", "Invalid browser ID")
      const client = this.clients.get(id)
      if (!this.connected(client)) throw new AppError("BROWSER_DISCONNECTED", "Connect this browser before selecting it")
      if (id !== this.selection.browser?.id) await this.updateSelection(client.browser)
      return this.status()
    })
  }

  async identify(input: unknown, signal?: AbortSignal): Promise<string | null> {
    let request
    try {
      request = parseBrowserIdentityRequest(input)
    } catch (error) {
      throw new AppError("INVALID_PARAMS", error instanceof Error ? error.message : "Invalid browser identity request")
    }
    signal?.throwIfAborted()
    const results = await Promise.allSettled([...this.clients.keys()].map(async (id) => {
      const matches = await this.execute({ name: "browser.identify", input: { ...request } }, id, { signal, timeoutMs: 3000 })
      return matches === true && this.connected(this.clients.get(id)) ? id : null
    }))
    signal?.throwIfAborted()
    const matches = results.flatMap(result => result.status === "fulfilled" && result.value ? [result.value] : [])
    return matches.length === 1 ? matches[0]! : null
  }

  async register(peer: RpcPeer, input: unknown) {
    const params = parseNativeValue(browserRegisterSchema, input)
    peer.validateOutbound = parseHostMessage
    const reject = async (code: string, message: string) => {
      await peer.send({ type: "error", requestId: null, code, message })
      peer.socket.end()
    }
    if (params.protocolVersion !== PROTOCOL_VERSION) return reject("PROTOCOL_INCOMPATIBLE", `Unsupported protocol version ${params.protocolVersion}; expected ${PROTOCOL_VERSION}`)
    if (this.clients.has(params.browser.id)) return reject("BROWSER_ALREADY_CONNECTED", "Browser is already connected")
    peer.context.browserId = params.browser.id
    const client = { browser: params.browser, peer }
    this.clients.set(params.browser.id, client)
    peer.once("closed", () => {
      if (this.clients.get(params.browser.id) === client) {
        this.clients.delete(params.browser.id)
        void this.ensureSelected().catch(error => this.logs.write("error", "newsnext::connection", String(error)))
        this.emit("changed")
        this.logs.write("info", "newsnext::connection", `${params.browser.browser} disconnected`)
      }
    })
    await this.ensureSelected()
    if (this.clients.get(params.browser.id) !== client || !this.connected(client)) return
    await peer.send({ type: "ready", protocolVersion: PROTOCOL_VERSION, daemonVersion: DAEMON_VERSION } satisfies HostToExtension)
    this.emit("changed")
    this.logs.write("info", "newsnext::connection", `${params.browser.browser} connected`)
  }

  require(context: Context): Client {
    const client = context.browserId ? this.clients.get(context.browserId) : undefined
    if (!client || (context.peer && client.peer !== context.peer)) throw new AppError("BROWSER_DISCONNECTED", "The browser disconnected")
    return client
  }

  capture(): BrowserLease {
    const id = this.selection.browser?.id ?? null
    return { id, revision: this.selection.revision, client: id ? this.clients.get(id) : undefined, signal: this.controller.signal, used: false }
  }

  assertCurrent(lease: BrowserLease) {
    if (lease.revision !== this.selection.revision) throw new AppError("BROWSER_CHANGED", "The selected browser changed; retry this request")
  }

  async execute(request: BrowserOperation, target: BrowserLease | string, options: CallOptions = {}) {
    request = parseNativeValue(browserOperationSchema, request)
    const client = typeof target === "string" ? this.clients.get(target) : target.client
    if (typeof target !== "string") {
      target.used = true
      this.assertCurrent(target)
      if (!target.id) throw new AppError("BROWSER_NOT_SELECTED", "Connect a browser extension to continue")
    }
    if (!client || this.clients.get(client.browser.id) !== client) throw new AppError("BROWSER_DISCONNECTED", "The selected browser is not connected")
    try {
      const signal = typeof target === "string" ? options.signal : AbortSignal.any([target.signal, ...(options.signal ? [options.signal] : [])])
      const data = await client.peer.call("execute", { request }, { ...options, signal })
      if (typeof target !== "string") this.assertCurrent(target)
      return data
    } catch (error) {
      if (typeof target !== "string") this.assertCurrent(target)
      if (error instanceof AppError && error.code === "RPC_DISCONNECTED") throw new AppError("BROWSER_DISCONNECTED", "The browser disconnected")
      throw error
    }
  }

  async close() {
    this.closing = true
    await this.queue
    this.controller.abort()
    for (const client of this.clients.values()) client.peer.destroy()
    this.clients.clear()
  }
}
