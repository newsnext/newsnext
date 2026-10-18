import type { JsonObject } from "../identity.ts"

export interface TaskInput extends Record<string, unknown> {
  timeoutMs: number
  sdkModule: string
  sourceRuntime: string
}

export interface TaskError { name: string, message: string, code: string, loginUrl?: string }
type Outcome = { result: unknown, error?: never } | { error: TaskError, result?: never }

export type HostMessage
  = | { type: "task", id: string, input: TaskInput }
    | { type: "source-call", taskId: string, callId: string, call: unknown }
    | ({ type: "reply", callId: string } & Outcome)

export type WorkerMessage
  = | { type: "call", taskId: string, callId: string, method: string, params: unknown }
    | { type: "source-reply", taskId: string, callId: string, result: unknown }
    | { type: "reload", id: string }
    | ({ type: "done", id: string } & Outcome)

export interface InsightExecutionResult { output: JsonObject, dependencies: Record<string, string | null> }
