import type { Call, Context } from "./rpc.ts"
import type { HostMessage, WorkerMessage } from "./tasks/messages.ts"
import { randomUUID } from "node:crypto"
import { Worker } from "node:worker_threads"
import { feedModulePath, sdkModulePath } from "./config.ts"
import { AppError, errorInfo } from "./errors.ts"

// Bun queues worker_threads messages while asynchronous module initialization runs.
interface Task { id: string, input: Record<string, unknown>, timeoutMs: number, context: Context, controller: AbortController, resolve: (value: unknown) => void, reject: (error: Error) => void, cleanup: () => void, state?: State }
interface State { worker: Worker, key: string, task?: Task, idle?: NodeJS.Timeout, calls: Map<string, { resolve: (value: unknown) => void, reject: (error: Error) => void }> }
export class Runtime {
  private states = new Set<State>()
  private queue: Task[] = []
  private closed = false
  readonly call: Call
  constructor(call: Call) {
    this.call = call
  }

  execute(input: Record<string, unknown>, timeoutMs = 60000, context: Context = {}): Promise<unknown> {
    if (this.closed) return Promise.reject(new AppError("JAVASCRIPT_FAILED", "Runtime is closed"))
    context.signal?.throwIfAborted()
    if (input.kind === "source" && this.feedTask(input.executionId, input.workerId)) {
      return Promise.reject(new AppError("FEED_FAILED", "Local Feed execution already exists"))
    }
    if (context.taskDepth && this.states.size >= 4 && ![...this.states].some(state => !state.task)) return Promise.reject(new AppError("RPC_OVERLOADED", "Nested JavaScript execution exceeds Worker capacity"))
    if (this.queue.length >= 64) return Promise.reject(new AppError("RPC_OVERLOADED", "JavaScript task queue is full"))
    return new Promise((resolve, reject) => {
      const task: Task = { id: randomUUID(), input, timeoutMs, context, controller: new AbortController(), resolve, reject, cleanup: () => {} }
      const cancel = () => this.finish(task, new AppError(context.signal?.aborted ? "ABORTED" : "TIMEOUT", context.signal?.aborted ? "JavaScript task aborted" : "JavaScript task timed out"), undefined, true)
      const timer = setTimeout(cancel, timeoutMs + 1000)
      context.signal?.addEventListener("abort", cancel, { once: true })
      task.cleanup = () => {
        clearTimeout(timer)
        context.signal?.removeEventListener("abort", cancel)
      }
      this.queue.push(task)
      this.schedule()
    })
  }

  /** Call functions inside the active Feed task; never allocate another Worker. */
  callFeed(executionId: string, workerId: string, call: unknown): Promise<unknown> {
    const state = this.feedTask(executionId, workerId)?.state
    if (!state?.task) return Promise.reject(new AppError("FEED_FAILED", "Local Feed execution expired"))
    if (state.calls.size >= 64) return Promise.reject(new AppError("RPC_OVERLOADED", "Too many local Feed calls"))
    const taskId = state.task.id
    return new Promise((resolve, reject) => {
      const callId = randomUUID()
      state.calls.set(callId, { resolve, reject })
      try {
        state.worker.postMessage({ type: "feed-call", taskId, callId, call } satisfies HostMessage)
      } catch (error) {
        state.calls.delete(callId)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  cancelFeed(executionId: string, workerId: string): void {
    const task = this.feedTask(executionId, workerId)
    if (task) this.finish(task, new AppError("ABORTED", "Local Feed execution aborted"), undefined, true)
  }

  private feedTask(executionId: unknown, workerId: unknown): Task | undefined {
    const matches = (task: Task) => task.input.kind === "source" && task.input.executionId === executionId && task.input.workerId === workerId
    return this.queue.find(matches) ?? [...this.states].find(state => state.task && matches(state.task))?.task
  }

  private schedule() {
    if (this.closed) return
    while (this.queue.length) {
      const task = this.queue[0]!
      const key = `${task.input.kind}:${task.input.entry ?? ""}:${task.input.revision ?? ""}:${task.input.workerId ?? ""}`
      let state = [...this.states].find(state => !state.task && state.key === key)
      if (!state) {
        if (this.states.size >= 4) {
          const idle = [...this.states].find(state => !state.task)
          if (!idle) return
          this.retire(idle)
        }
        try {
          state = { worker: new Worker(new URL(import.meta.url.endsWith(".ts") ? "./tasks/worker.mjs" : "./worker.js", import.meta.url)), key, calls: new Map() }
          this.states.add(state)
          const current = state
          state.worker.on("error", (error) => {
            if (current.task) this.finish(current.task, error instanceof Error ? error : new Error(String(error)), undefined, true)
            else this.retire(current)
          })
          state.worker.on("exit", () => {
            if (current.task) this.finish(current.task, new Error("JavaScript Worker exited"), undefined, true)
            else this.retire(current)
          })
          state.worker.on("message", (message) => {
            void this.message(current, message).catch((error) => {
              if (current.task) this.finish(current.task, error, undefined, true)
            })
          })
        } catch (error) {
          this.queue.shift()
          task.cleanup()
          task.reject(error as Error)
          continue
        }
      }
      this.queue.shift()
      clearTimeout(state.idle)
      state.task = task
      task.state = state
      try {
        state.worker.postMessage({ type: "task", id: task.id, input: { ...task.input, timeoutMs: task.timeoutMs, sdkModule: sdkModulePath, feedRuntime: feedModulePath } } satisfies HostMessage)
      } catch (error) {
        this.finish(task, error as Error, undefined, true)
      }
    }
  }

  private async message(state: State, message: WorkerMessage) {
    const task = state.task
    if (!task) return
    if (message.type === "feed-reply" && message.taskId === task.id) {
      const call = state.calls.get(message.callId)
      state.calls.delete(message.callId)
      call?.resolve(message.result)
      return
    }
    if (message.type === "reload" && message.id === task.id) {
      state.task = undefined
      task.state = undefined
      this.retire(state)
      this.queue.unshift(task)
      this.schedule()
      return
    }
    if (message.type === "done" && message.id === task.id) {
      this.finish(task, message.error ? Object.assign(new AppError(message.error.code, message.error.message), message.error) : undefined, message.result, Boolean(message.error) || ["eval", "catalog", "plugin"].includes(String(task.input.kind)))
      return
    }
    if (message.type !== "call" || message.taskId !== task.id || !message.method || !message.callId) return
    try {
      const result = await this.call(message.method, message.params, { ...task.context, signal: task.controller.signal, taskDepth: (task.context.taskDepth ?? 0) + 1 })
      if (state.task === task) state.worker.postMessage({ type: "reply", callId: message.callId, result } satisfies HostMessage)
    } catch (error) {
      if (state.task === task) state.worker.postMessage({ type: "reply", callId: message.callId, error: errorInfo(error) } satisfies HostMessage)
    }
  }

  private finish(task: Task, error?: Error, result?: unknown, retire = false) {
    const queued = this.queue.indexOf(task)
    if (queued >= 0) this.queue.splice(queued, 1)
    const state = task.state
    if (state && state.task !== task) return
    task.cleanup()
    task.controller.abort()
    if (state) {
      for (const call of state.calls.values()) call.reject(error ?? new AppError("FEED_FAILED", "Local Feed execution ended"))
      state.calls.clear()
      state.task = undefined
      if (retire) {
        this.retire(state)
      } else {
        state.idle = setTimeout(() => this.retire(state), 10000)
        state.idle.unref()
      }
    }
    if (error) task.reject(error)
    else task.resolve(result)
    this.schedule()
  }

  private retire(state: State) {
    if (!this.states.delete(state)) return
    clearTimeout(state.idle)
    return state.worker.terminate()
  }

  async close() {
    this.closed = true
    for (const task of [...this.queue]) this.finish(task, new Error("Runtime is closed"))
    await Promise.all([...this.states].map((state) => {
      if (state.task) this.finish(state.task, new Error("Runtime is closed"))
      return this.retire(state)
    }))
  }
}
