import type { DatabaseStore } from "./store.ts"
import { Worker } from "node:worker_threads"
import { AppError } from "../errors.ts"

// Bun queues worker_threads messages while asynchronous module initialization runs.
type Method = Exclude<keyof DatabaseStore, "close">
interface Task { id: number, method: Method, args: unknown[], resolve: (result: unknown) => void, reject: (error: Error) => void }
interface Slot { worker: Worker, ready: Promise<void>, task?: Task, idle?: NodeJS.Timeout }
type Response = { type: "ready" } | { type: "error", error: { code: string, message: string } } | { id: number, result: unknown, error?: { code: string, message: string } }

// Read-only connections are pooled; a single persistent writer owns all transactions.
export class DatabaseWorkers {
  private workers = new Set<Slot>()
  private queue: Task[] = []
  private pending = new Set<Promise<unknown>>()
  private retired = new Set<Promise<void>>()
  private nextId = 0
  private closing?: Promise<void>
  private failure?: Error
  private readonly database: string
  private readonly options: { readonly: boolean, create?: boolean }

  constructor(database: string, options: { readonly: boolean, create?: boolean }) {
    this.database = database
    this.options = options
  }

  async open() {
    if (this.closing) throw new Error("Database workers are closed")
    if (this.failure) throw this.failure
    await ([...this.workers][0] ?? this.spawn()).ready
  }

  request<M extends Method>(method: M, ...args: Parameters<DatabaseStore[M]>): Promise<ReturnType<DatabaseStore[M]>> {
    if (this.closing) return Promise.reject(new Error("Database workers are closed"))
    if (this.failure) return Promise.reject(this.failure)
    if (this.queue.length >= 64) return Promise.reject(new AppError("RPC_OVERLOADED", "Database query queue is full"))
    const promise = new Promise<unknown>((resolve, reject) => {
      this.queue.push({ id: ++this.nextId, method, args, resolve, reject })
      this.schedule()
    })
    this.pending.add(promise)
    void promise.then(() => this.pending.delete(promise), () => this.pending.delete(promise))
    return promise as Promise<ReturnType<DatabaseStore[M]>>
  }

  private spawn(): Slot {
    const ready = Promise.withResolvers<void>()
    const slot: Slot = {
      worker: new Worker(new URL(import.meta.url.endsWith(".ts") ? "./database-worker.mjs" : "./database-worker.js", import.meta.url), { workerData: { database: this.database, options: this.options } }),
      ready: ready.promise,
    }
    void slot.ready.catch(() => {})
    this.workers.add(slot)
    const failed = (error: Error) => {
      ready.reject(error)
      this.failed(slot, error)
    }
    slot.worker.on("message", (message: Response) => {
      if ("type" in message) {
        if (message.type === "error") {
          failed(new AppError(message.error.code, message.error.message))
          return
        }
        ready.resolve()
        if (!slot.task) this.release(slot)
        return
      }
      const task = slot.task
      if (!task || message.id !== task.id) return
      slot.task = undefined
      if (message.error) task.reject(new AppError(message.error.code, message.error.message))
      else task.resolve(message.result)
      this.release(slot)
      this.schedule()
    })
    slot.worker.on("error", error => failed(error instanceof Error ? error : new Error(String(error))))
    slot.worker.on("exit", () => failed(new Error("Database worker exited")))
    return slot
  }

  private release(slot: Slot) {
    slot.worker.unref()
    clearTimeout(slot.idle)
    if (this.options.readonly) {
      slot.idle = setTimeout(() => this.retire(slot), 10000)
      slot.idle.unref()
    }
  }

  private schedule() {
    while (!this.failure && this.queue.length) {
      let slot = [...this.workers].find(slot => !slot.task)
      if (!slot) {
        if (this.workers.size >= (this.options.readonly ? 2 : 1)) return
        try {
          slot = this.spawn()
        } catch (error) {
          this.queue.shift()!.reject(error as Error)
          continue
        }
      }
      const task = this.queue.shift()!
      clearTimeout(slot.idle)
      slot.task = task
      slot.worker.ref()
      try {
        slot.worker.postMessage({ id: task.id, method: task.method, args: task.args })
      } catch (error) {
        slot.task = undefined
        task.reject(error as Error)
        this.release(slot)
      }
    }
  }

  private failed(slot: Slot, error: Error) {
    if (!this.workers.delete(slot)) return
    clearTimeout(slot.idle)
    // An interrupted write may have committed. Fail closed instead of replaying it.
    if (!this.options.readonly) this.failure = error
    slot.task?.reject(error)
    slot.task = undefined
    const stopped = slot.worker.terminate().then(() => {})
    this.retired.add(stopped)
    void stopped.then(() => this.retired.delete(stopped))
    if (this.failure) {
      for (const task of this.queue.splice(0)) task.reject(this.failure)
    } else {
      this.schedule()
    }
  }

  private retire(slot: Slot) {
    if (!this.workers.delete(slot)) return
    clearTimeout(slot.idle)
    const closed = new Promise<void>((resolve) => {
      slot.worker.once("exit", () => resolve())
      slot.worker.ref()
      slot.worker.postMessage({ type: "close" })
    })
    this.retired.add(closed)
    void closed.then(() => this.retired.delete(closed))
  }

  close() {
    this.closing ??= Promise.resolve().then(async () => {
      // Drain accepted requests before releasing the writer lock and connections.
      await Promise.allSettled([...this.pending])
      for (const slot of this.workers) this.retire(slot)
      await Promise.all([...this.retired])
    })
    return this.closing
  }
}
