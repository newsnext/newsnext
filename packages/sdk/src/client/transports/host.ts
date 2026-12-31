import type { FeedFetchResult } from "../../models/feed.js"
import type { SdkTransport } from "../index.js"
import type { CallOptions, ScriptExec } from "../types.js"
import { createFetch } from "../fetch.js"
import { NewsNextError, prepareRequest } from "../protocol.js"
import { takeHostFetch } from "./host-fetch.js"

export { takeHostFetch }
export { pluginFetch } from "../fetch.js"

interface HostError {
  code: string
  message: string
  loginUrl?: string
  diagnostics?: FeedFetchResult[]
}
type HostResult<T> = { result: T } | { error: HostError }

interface HostTransport {
  widgetLoader?: boolean
  call: (request: string, id: string) => Promise<HostResult<unknown>>
  cancel: (id: string) => void
  stream: (request: string) => {
    next: () => Promise<{ done: boolean, value?: unknown, error?: HostError }>
    close: () => void
  }
}
interface HostBindings {
  __newsnextTransport?: HostTransport
  __newsnextExec?: (request: { command: string, args: readonly string[] }) => Promise<HostResult<Awaited<ReturnType<ScriptExec>>>>
  __newsnextSaveSecrets?: (request: { updates: Record<string, string>, values: string[] }) => Promise<HostResult<void>>
}

// Capture bridges before loading local modules. Only the SDK can use them.
const bindings = globalThis as HostBindings
const { __newsnextTransport: bridge, __newsnextExec: runCommand, __newsnextSaveSecrets: persist } = bindings
export const widgetLoader = bridge?.widgetLoader === true
delete bindings.__newsnextTransport
delete bindings.__newsnextExec
delete bindings.__newsnextSaveSecrets

type Invoke = (name: string, serialized: string, options: CallOptions) => Promise<unknown> | undefined
let invoke: Invoke | undefined
export function installPluginInvoker(callback: Invoke) {
  invoke = callback
}

function unwrap<T>(frame: HostResult<T>): T {
  if ("error" in frame) throw new NewsNextError(frame.error.code, frame.error.message, frame.error)
  return frame.result
}

const exec: ScriptExec = async (command, args = []) => {
  if (!runCommand) throw new NewsNextError("FORBIDDEN", "No exec rules declared for this script")
  return unwrap(await runCommand({ command, args }))
}

export async function saveSecrets(updates: Record<string, string>, values: string[]) {
  if (!persist) throw new NewsNextError("FORBIDDEN", "No secrets declared for this loader")
  unwrap(await persist({ updates, values }))
}

export function scriptContext(install?: (fetch: typeof globalThis.fetch) => void) {
  const signal = new AbortController().signal
  const fetch = takeHostFetch()
  install?.(fetch)
  return { signal, exec, fetch: createFetch({ signal, fetch }) }
}

let sequence = 0
export const transport: SdkTransport = async function* (request, { signal, timeoutMs }) {
  signal?.throwIfAborted()
  if (!bridge) {
    throw new NewsNextError("FORBIDDEN", "The NewsNext client is unavailable in this script")
  }
  const { serialized } = prepareRequest(request, timeoutMs)
  const method = Reflect.get(request, "method")
  if (typeof method === "string" && method.startsWith("plugins.") && invoke) {
    const local = invoke(method.slice("plugins.".length), serialized, { signal, timeoutMs })
    if (local) {
      yield await local
      return
    }
  }
  if (method !== "history.export") {
    const id = String(++sequence)
    const abort = () => bridge.cancel(id)
    const pending = bridge.call(serialized, id)
    signal?.addEventListener("abort", abort, { once: true })
    try {
      const frame = await pending
      signal?.throwIfAborted()
      yield unwrap(frame)
    } finally {
      signal?.removeEventListener("abort", abort)
    }
    return
  }
  const stream = bridge.stream(serialized)
  const abort = () => stream.close()
  signal?.addEventListener("abort", abort, { once: true })
  try {
    while (true) {
      const frame = await stream.next()
      signal?.throwIfAborted()
      if (frame.error) throw new NewsNextError(frame.error.code, frame.error.message, frame.error)
      if (frame.done) return
      yield frame.value
    }
  } finally {
    signal?.removeEventListener("abort", abort)
    stream.close()
  }
}
