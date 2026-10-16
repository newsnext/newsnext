import type { ExtensionCommand, HostToExtension, NativeNotification, Worker, Workspace, WorkspaceLiveCard } from "../vendor/native-protocol.ts"
import type { Logs } from "./logs.ts"
import type { CallOptions, Context, RpcPeer } from "./rpc.ts"
import { EventEmitter } from "node:events"
import { workerRegisterSchema } from "../vendor/native-protocol.ts"
import { CAPABILITIES, DAEMON_VERSION, PROTOCOL_VERSION } from "./config.ts"
import { AppError, errorInfo } from "./errors.ts"
import { createId } from "./identity.ts"
import { parseNative } from "./validation.ts"
import { emptyWorkspace } from "./workspace.ts"

interface Client { worker: Worker, peer: RpcPeer, activeAt: number, collectionSubscribed: boolean, logsSubscribed: boolean }
export class Workers extends EventEmitter {
  hostLoad?: (id: string, snapshot: boolean, signal?: AbortSignal) => Promise<unknown>
  available: () => boolean = () => this.clients.size > 0
  workspace: Workspace | undefined
  readonly clients = new Map<string, Client>()
  private revision = 0
  readonly logs: Logs

  constructor(logs: Logs) {
    super()
    this.logs = logs
  }

  async register(peer: RpcPeer, input: unknown) {
    const params = parseNative(workerRegisterSchema, input)
    const reject = async (code: string, message: string) => {
      await peer.send({ type: "error", requestId: null, code, message })
      peer.socket.end()
    }
    if (params.protocolVersion !== PROTOCOL_VERSION) return reject("PROTOCOL_INCOMPATIBLE", `Unsupported protocol version ${params.protocolVersion}; expected ${PROTOCOL_VERSION}`)
    if (this.clients.has(params.worker.id)) return reject("WORKER_ALREADY_CONNECTED", "Worker is already connected")
    // Workspace belongs to the daemon; browser registrations never seed it.
    peer.context.workerId = params.worker.id
    const client: Client = { worker: params.worker, peer, activeAt: Date.now(), collectionSubscribed: false, logsSubscribed: false }
    this.clients.set(params.worker.id, client)
    peer.once("closed", () => {
      if (this.clients.get(params.worker.id) === client) {
        this.clients.delete(params.worker.id)
        this.emit("changed")
        this.logs.write("info", "newsnext::connection", `${params.worker.browser} disconnected`)
      }
    })
    this.revision++
    await peer.send({ type: "ready", protocolVersion: PROTOCOL_VERSION, daemonVersion: DAEMON_VERSION, capabilities: CAPABILITIES, insightServerUrl: "", insights: [], localSources: {}, workspace: emptyWorkspace(), localCardIds: [], workerRoutingRevision: this.revision, offlineWorkers: [] } satisfies HostToExtension)
    this.emit("changed")
    this.logs.write("info", "newsnext::connection", `${params.worker.browser} connected`)
  }

  require(context: Context): Client {
    const client = context.workerId ? this.clients.get(context.workerId) : undefined
    if (!client || (context.peer && client.peer !== context.peer)) throw new AppError("WORKER_DISCONNECTED", "The NewsNext Worker disconnected")
    client.activeAt = Date.now()
    return client
  }

  notify<Method extends NativeNotification["method"]>(method: Method, params: Extract<NativeNotification, { method: Method }>["params"], _predicate?: (client: Client) => boolean): void {
    this.emit("event", { method, params })
  }

  card(id: string): WorkspaceLiveCard {
    const card = this.workspace?.liveCards[id]
    if (!card) throw new AppError("LIVE_CARD_FAILED", "The LiveCard is not available in the Workspace")
    return card
  }

  async execute(request: ExtensionCommand, workerId?: string, options: CallOptions = {}) {
    const client = workerId ? this.clients.get(workerId) : [...this.clients.values()].sort((a, b) => b.activeAt - a.activeAt || a.worker.id.localeCompare(b.worker.id))[0]
    if (!client) throw new AppError("WORKER_DISCONNECTED", "No matching NewsNext Worker is connected")
    client.activeAt = Date.now()
    try {
      const data = await client.peer.call("execute", { request }, options)
      return { worker: client.worker, result: { ok: true as const, data } }
    } catch (error) {
      if (error instanceof AppError && ["WORKER_DISCONNECTED", "TIMEOUT", "ABORTED"].includes(error.code)) throw error
      return { worker: client.worker, result: { ok: false as const, error: { ...errorInfo(error), ...(error instanceof Error && "loginUrl" in error ? { loginUrl: error.loginUrl } : {}) } } }
    }
  }

  async load(cardId: string, snapshotOnly: boolean, options: CallOptions = {}) {
    const card = this.card(cardId)
    if (this.hostLoad) return { workerId: "daemon", data: await this.hostLoad(cardId, snapshotOnly, options.signal) }
    const execution = await this.execute({ type: "action.execute", id: createId(), name: snapshotOnly ? "liveCard.readSnapshot" : "liveCard.load", input: { cardId } }, card.workerId, options)
    if (!execution.result.ok) throw new AppError(execution.result.error.code, execution.result.error.message)
    return { workerId: card.workerId, data: execution.result.data }
  }

  snapshot() {
    return this.workspace ?? emptyWorkspace()
  }

  close() {
    for (const client of this.clients.values()) client.peer.destroy()
    this.clients.clear()
  }
}
