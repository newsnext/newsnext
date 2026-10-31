import type { Socket } from "node:net"
import { Buffer } from "node:buffer"
import { randomUUID } from "node:crypto"
import { EventEmitter } from "node:events"
import { createConnection } from "node:net"
import { AppError, errorInfo } from "./errors.ts"
import { encodeFrame, FrameDecoder } from "./framing.ts"

export interface Request { jsonrpc: "2.0", id: string, method: string, params?: unknown }
export interface CallOptions { timeoutMs?: number, signal?: AbortSignal }
export interface Context { peer?: RpcPeer, browserId?: string, signal?: AbortSignal, taskDepth?: number, refreshTimeout?: () => void }
export type Call = (method: string, params: unknown, context?: Context) => Promise<unknown>
export class RpcPeer extends EventEmitter {
  readonly socket: Socket
  handler?: Call
  validateOutbound?: (frame: unknown) => void
  context: Context
  private pending = new Map<string, { resolve: (value: unknown) => void, reject: (error: Error) => void }>()

  private inbound = new Map<string, AbortController>()
  private first: Promise<void> = Promise.resolve()
  private closed = false
  constructor(socket: Socket) {
    super()
    this.socket = socket
    this.context = { peer: this }
    const decoder = new FrameDecoder()
    socket.on("data", (chunk) => {
      try {
        for (const frame of decoder.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk)) this.receive(frame)
      } catch (error) {
        socket.destroy(error as Error)
      }
    })
    socket.on("end", () => {
      try {
        decoder.end()
      } catch (error) {
        socket.destroy(error as Error)
      }
    })
    socket.on("error", error => this.close(error))
    socket.on("close", () => this.close(new AppError("RPC_DISCONNECTED", "RPC connection closed")))
  }

  static async connect(endpoint: string) {
    const socket = createConnection(endpoint)
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve)
      socket.once("error", reject)
    })
    return new RpcPeer(socket)
  }

  private close(error: Error) {
    if (this.closed) return
    this.closed = true
    for (const waiter of this.pending.values()) waiter.reject(error)
    this.pending.clear()
    for (const controller of this.inbound.values()) controller.abort(error)
    this.inbound.clear()
    this.emit("closed", error)
  }

  destroy() {
    this.socket.destroy()
  }

  async send(envelope: unknown) {
    this.validateOutbound?.(envelope)
    if (this.closed || this.socket.destroyed) throw new AppError("RPC_DISCONNECTED", "RPC connection closed")
    if (this.socket.writableLength > 64 * 1024 * 1024) {
      this.socket.destroy()
      throw new Error("IPC output buffer is full")
    }
    await new Promise<void>((resolve, reject) => this.socket.write(encodeFrame(envelope), error => error ? reject(error) : resolve()))
  }

  notify(method: string, params: unknown) {
    return this.send({ type: "rpc", message: { jsonrpc: "2.0", method, params } })
  }

  async call(method: string, params: unknown = {}, options: CallOptions = {}): Promise<unknown> {
    options.signal?.throwIfAborted()
    if (this.pending.size >= 64) throw new AppError("RPC_OVERLOADED", "Too many outstanding RPC calls")
    const id = randomUUID()
    return new Promise((resolve, reject) => {
      const abort = () => {
        void this.notify("$/cancelRequest", { id }).catch(() => undefined)
        finish(new AppError("ABORTED", "NewsNext request was aborted"))
      }
      const timer = setTimeout(() => finish(new AppError("TIMEOUT", "Timed out waiting for the RPC response")), options.timeoutMs ?? 60000)
      const pending = this.pending
      function finish(error?: Error, value?: unknown) {
        if (!pending.delete(id)) return
        clearTimeout(timer)
        options.signal?.removeEventListener("abort", abort)
        if (error) reject(error)
        else resolve(value)
      }
      this.pending.set(id, { resolve: value => finish(undefined, value), reject: error => finish(error) })
      options.signal?.addEventListener("abort", abort, { once: true })
      void this.send({ type: "rpc", message: { jsonrpc: "2.0", id, method, params } }).catch(error => finish(error))
    })
  }

  private receive(frame: unknown) {
    if (!frame || typeof frame !== "object") throw new Error("Invalid RPC envelope")
    const envelope = frame as { type?: string, message?: Record<string, unknown> }
    if (envelope.type !== "rpc") {
      this.first = this.first.then(async () => {
        await this.onEnvelope?.(frame)
      }).catch((error) => {
        this.emit("failure", error)
        this.destroy()
      })
      this.emit("envelope", frame)
      return
    }
    const message = envelope.message
    if (!message || message.jsonrpc !== "2.0") throw new Error("Invalid RPC message")
    if (typeof message.method !== "string") {
      if (typeof message.id !== "string") throw new Error("Invalid RPC response ID")
      const pending = this.pending.get(message.id)
      if (!pending) return
      if (Object.hasOwn(message, "result") === Object.hasOwn(message, "error")) throw new Error("Invalid RPC response")
      if (message.error) {
        const e = message.error as { message: string, data?: { code?: string, name?: string, loginUrl?: string }, code: number }
        pending.reject(Object.assign(new AppError(e.data?.code ?? "ACTION_EXECUTION_FAILED", e.message, e.code), e.data))
      } else {
        pending.resolve(message.result)
      }
      return
    }
    if (message.id === undefined) {
      if (message.method === "$/cancelRequest") this.inbound.get(String((message.params as { id?: unknown })?.id))?.abort(new AppError("ABORTED", "RPC request canceled"))
      this.emit("notification", message.method, message.params)
      return
    }
    if (typeof message.id !== "string" || !message.id || Object.hasOwn(message, "result") || Object.hasOwn(message, "error")) throw new Error("Invalid RPC request")
    const request = message as unknown as Request
    if (this.inbound.size >= 64 || this.inbound.has(request.id)) {
      void this.respond(request.id, undefined, new AppError("RPC_OVERLOADED", "Too many outstanding requests")).catch(() => this.destroy())
      return
    }
    const controller = new AbortController()
    this.inbound.set(request.id, controller)
    const timeout = setTimeout(() => controller.abort(new AppError("TIMEOUT", "Request timed out")), 602000)
    void this.first.then(async () => {
      if (!this.handler) throw new AppError("METHOD_NOT_FOUND", "RPC handler is not initialized", -32601)
      const result = await this.handler(request.method, request.params ?? {}, { ...this.context, signal: controller.signal, refreshTimeout: () => {
        timeout.refresh()
      } })
      await this.respond(request.id, result)
      this.emit("responded", request.method)
    }).catch(error => this.respond(request.id, undefined, error)).catch(() => this.destroy()).finally(() => {
      clearTimeout(timeout)
      this.inbound.delete(request.id)
    })
  }

  onEnvelope?: (frame: unknown) => Promise<void>
  private respond(id: string, result?: unknown, error?: unknown) {
    return this.send({ type: "rpc", message: error ? { jsonrpc: "2.0", id, error: { code: error instanceof AppError ? error.rpcCode : -32000, message: errorInfo(error).message, data: errorInfo(error) } } : { jsonrpc: "2.0", id, result: result ?? null } })
  }
}
