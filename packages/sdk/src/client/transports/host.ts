import type { FeedFetchResult } from "../../models/developer.js"
import type { SdkTransport } from "../index.js"
import type { CallOptions } from "../types.js"
import { NewsNextError, prepareRequest } from "../protocol.js"

declare const __newsnextTransport: {
  call: (method: string, input: unknown, id: string, timeout: number) => Promise<{ result?: unknown, error?: { code: string, message: string, loginUrl?: string, diagnostics?: FeedFetchResult[] } }>
  cancel: (id: string) => void
  stream: (request: string) => {
    next: () => Promise<{ done: boolean, value?: unknown, error?: { code: string, message: string, loginUrl?: string, diagnostics?: FeedFetchResult[] } }>
    close: () => void
  }
}

let sequence = 0
export async function callHost(method: string, params: unknown, options: CallOptions = {}): Promise<any> {
  options.signal?.throwIfAborted()
  const id = String(++sequence)
  const abort = () => __newsnextTransport.cancel(id)
  const pending = __newsnextTransport.call(method, params, id, options.timeoutMs ?? 60000)
  options.signal?.addEventListener("abort", abort, { once: true })
  try {
    const frame = await pending
    options.signal?.throwIfAborted()
    if (frame.error) throw new NewsNextError(frame.error.code, frame.error.message, frame.error)
    return frame.result
  } finally {
    options.signal?.removeEventListener("abort", abort)
  }
}
export const transport: SdkTransport = async function* (request, options) {
  options.signal?.throwIfAborted()
  const prepared = prepareRequest(request, options.timeoutMs)
  if (Reflect.get(request, "method") !== "history.export") {
    yield await callHost("sdk.request", prepared.serialized, options)
    return
  }
  const stream = __newsnextTransport.stream(prepared.serialized)
  const abort = () => stream.close()
  options.signal?.addEventListener("abort", abort, { once: true })
  try {
    while (true) {
      const frame = await stream.next()
      options.signal?.throwIfAborted()
      if (frame.error) throw new NewsNextError(frame.error.code, frame.error.message, frame.error)
      if (frame.done) return
      yield frame.value
    }
  } finally {
    options.signal?.removeEventListener("abort", abort)
    stream.close()
  }
}

export { fetchThroughHost } from "./host-fetch.js"
