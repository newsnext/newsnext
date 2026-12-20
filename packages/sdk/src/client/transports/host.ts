import type { FeedFetchResult } from "../../models/developer.js"
import type { SdkTransport } from "../index.js"
import type { ScriptExec } from "../types.js"
import { createFetch } from "../fetch.js"
import { NewsNextError, prepareRequest } from "../protocol.js"
import { takeHostFetch } from "./host-fetch.js"

export { takeHostFetch }

interface HostError {
  code: string
  message: string
  loginUrl?: string
  diagnostics?: FeedFetchResult[]
}
type HostResult<T> = { result: T } | { error: HostError }

declare const __newsnextTransport: {
  call: (request: string, id: string) => Promise<HostResult<unknown>>
  cancel: (id: string) => void
  stream: (request: string) => {
    next: () => Promise<{ done: boolean, value?: unknown, error?: HostError }>
    close: () => void
  }
}
declare const __newsnextExec: (request: { command: string, args: readonly string[] }) => Promise<HostResult<Awaited<ReturnType<ScriptExec>>>>
declare const __newsnextSaveSecrets: (request: { updates: Record<string, string>, values: string[] }) => Promise<HostResult<void>>

function unwrap<T>(frame: HostResult<T>): T {
  if ("error" in frame) throw new NewsNextError(frame.error.code, frame.error.message, frame.error)
  return frame.result
}

const exec: ScriptExec = async (command, args = []) => {
  if (typeof __newsnextExec === "undefined") throw new NewsNextError("FORBIDDEN", "No exec rules declared for this script")
  return unwrap(await __newsnextExec({ command, args }))
}

export async function saveSecrets(updates: Record<string, string>, values: string[]) {
  if (typeof __newsnextSaveSecrets === "undefined") throw new NewsNextError("FORBIDDEN", "No secrets declared for this loader")
  unwrap(await __newsnextSaveSecrets({ updates, values }))
}

export function scriptContext() {
  const signal = new AbortController().signal
  return { signal, exec, fetch: createFetch({ signal, fetch: takeHostFetch() }) }
}

let sequence = 0
export const transport: SdkTransport = async function* (request, { signal, timeoutMs }) {
  signal?.throwIfAborted()
  if (typeof __newsnextTransport === "undefined") {
    throw new NewsNextError("FORBIDDEN", "The NewsNext client is unavailable in this script")
  }
  const { serialized } = prepareRequest(request, timeoutMs)
  if (Reflect.get(request, "method") !== "history.export") {
    const id = String(++sequence)
    const abort = () => __newsnextTransport.cancel(id)
    const pending = __newsnextTransport.call(serialized, id)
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
  const stream = __newsnextTransport.stream(serialized)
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
