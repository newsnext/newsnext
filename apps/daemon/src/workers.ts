import type { BrowserOperation, HostToExtension, Worker, Workspace, WorkspaceLiveCard } from "@newsnext/sdk/native-protocol"
import type { Logs } from "./logs.ts"
import type { CallOptions, Context, RpcPeer } from "./rpc.ts"
import { EventEmitter } from "node:events"
import { browserOperationSchema, workerRegisterSchema } from "@newsnext/sdk/native-protocol"
import { DAEMON_VERSION, PROTOCOL_VERSION } from "./config.ts"
import { AppError, errorInfo } from "./errors.ts"
import { parseNative } from "./native-validation.ts"
import { emptyWorkspace } from "./workspace.ts"

interface Client { worker: Worker, peer: RpcPeer, activeAt: number }
export class Workers extends EventEmitter {
  workspace: Workspace | undefined
  readonly clients = new Map<string, Client>()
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
    const client: Client = { worker: params.worker, peer, activeAt: Date.now() }
    this.clients.set(params.worker.id, client)
    peer.once("closed", () => {
      if (this.clients.get(params.worker.id) === client) {
        this.clients.delete(params.worker.id)
        this.emit("changed")
        this.logs.write("info", "newsnext::connection", `${params.worker.browser} disconnected`)
      }
    })
    await peer.send({ type: "ready", protocolVersion: PROTOCOL_VERSION, daemonVersion: DAEMON_VERSION } satisfies HostToExtension)
    this.emit("changed")
    this.logs.write("info", "newsnext::connection", `${params.worker.browser} connected`)
  }

  require(context: Context): Client {
    const client = context.workerId ? this.clients.get(context.workerId) : undefined
    if (!client || (context.peer && client.peer !== context.peer)) throw new AppError("WORKER_DISCONNECTED", "The NewsNext Worker disconnected")
    client.activeAt = Date.now()
    return client
  }

  card(id: string): WorkspaceLiveCard {
    const card = this.workspace?.liveCards[id]
    if (!card) throw new AppError("LIVE_CARD_FAILED", "The LiveCard is not available in the Workspace")
    return card
  }

  async execute(request: BrowserOperation, workerId?: string, options: CallOptions = {}) {
    request = parseNative(browserOperationSchema, request)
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

  snapshot() {
    return this.workspace ?? emptyWorkspace()
  }

  close() {
    for (const client of this.clients.values()) client.peer.destroy()
    this.clients.clear()
  }
}
