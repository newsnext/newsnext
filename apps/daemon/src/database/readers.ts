import type { WorkspaceLiveCard } from "@newsnext/internal-contracts/native-protocol"
import type { Search, searchHistory } from "./search.ts"
import { Worker } from "node:worker_threads"
import { AppError } from "../errors.ts"

type Result = Awaited<ReturnType<typeof searchHistory>>
interface Task { id: number, cards: WorkspaceLiveCard[], query: Search, resolve: (result: Result) => void, reject: (error: Error) => void }
interface Reader { worker: Worker, task?: Task, idle?: NodeJS.Timeout }

// Native query evaluation can occupy the calling JS thread even with async APIs.
// Keep two persistent read-only connections away from the daemon's event loop.
export class SearchReaders {
  private readers = new Set<Reader>()
  private queue: Task[] = []
  private pending = new Set<Promise<Result>>()
  private retired = new Set<Promise<void>>()
  private nextId = 0
  private closing?: Promise<void>
  readonly database: string
  constructor(database: string) {
    this.database = database
  }

  search(cards: WorkspaceLiveCard[], query: Search): Promise<Result> {
    if (this.closing) return Promise.reject(new Error("Database readers are closed"))
    if (this.queue.length >= 64) return Promise.reject(new AppError("RPC_OVERLOADED", "History query queue is full"))
    const promise = new Promise<Result>((resolve, reject) => {
      this.queue.push({ id: ++this.nextId, cards, query, resolve, reject })
      this.schedule()
    })
    this.pending.add(promise)
    void promise.then(() => this.pending.delete(promise), () => this.pending.delete(promise))
    return promise
  }

  private schedule() {
    while (!this.closing && this.queue.length) {
      let reader = [...this.readers].find(reader => !reader.task)
      if (!reader) {
        if (this.readers.size >= 2) return
        try {
          reader = { worker: new Worker(new URL(import.meta.url.endsWith(".ts") ? "./reader.mjs" : "./reader.js", import.meta.url), { workerData: { database: this.database } }) }
          const current = reader
          this.readers.add(current)
          current.worker.on("message", (message: { id: number, result: Result, error?: { code: string, message: string } }) => {
            const task = current.task
            if (!task || message.id !== task.id) return
            current.task = undefined
            if (message.error) task.reject(new AppError(message.error.code, message.error.message))
            else task.resolve(message.result)
            current.worker.unref()
            current.idle = setTimeout(() => this.retire(current), 10000)
            current.idle.unref()
            this.schedule()
          })
          current.worker.on("error", error => this.failed(current, error instanceof Error ? error : new Error(String(error))))
          current.worker.on("exit", () => this.failed(current, new Error("Database reader exited")))
        } catch (error) {
          this.queue.shift()!.reject(error as Error)
          continue
        }
      }
      const task = this.queue.shift()!
      clearTimeout(reader.idle)
      reader.task = task
      reader.worker.ref()
      try {
        reader.worker.postMessage({ id: task.id, cards: task.cards, query: task.query })
      } catch (error) {
        reader.task = undefined
        task.reject(error as Error)
        reader.worker.unref()
      }
    }
  }

  private failed(reader: Reader, error: Error) {
    if (!this.readers.delete(reader)) return
    clearTimeout(reader.idle)
    reader.task?.reject(error)
    reader.task = undefined
    this.schedule()
  }

  private retire(reader: Reader) {
    if (!this.readers.delete(reader)) return
    clearTimeout(reader.idle)
    const closed = new Promise<void>((resolve) => {
      reader.worker.once("exit", () => resolve())
      reader.worker.ref()
      reader.worker.postMessage({ type: "close" })
    })
    this.retired.add(closed)
    void closed.then(() => this.retired.delete(closed))
  }

  close() {
    this.closing ??= Promise.resolve().then(async () => {
      for (const task of this.queue.splice(0)) task.reject(new Error("Database readers are closed"))
      await Promise.allSettled([...this.pending])
      for (const reader of this.readers) this.retire(reader)
      await Promise.all([...this.retired])
    })
    return this.closing
  }
}
