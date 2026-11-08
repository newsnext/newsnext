import type { FeedFetchResult } from "@newsnext/sdk/models"
import type { CallOptions } from "@newsnext/sdk/runtime"
import { createClientWithTransport, NewsNextError, prepareRequest } from "@newsnext/sdk/runtime"

/** Selects the Go browser transport while retaining moejs's native streamed Response. */
export async function browserFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = new Request(input, init)
  request.headers.set("x-newsnext-transport", "browser")
  request.headers.set("x-newsnext-credentials", request.credentials)
  request.headers.set("x-newsnext-redirect", request.redirect)
  const response = await globalThis.fetch(request)
  const failure = response.headers.get("x-newsnext-error")
  if (failure) {
    await response.body?.cancel()
    const value = JSON.parse(failure) as { code: string, message: string, loginUrl?: string, diagnostics?: FeedFetchResult[] }
    throw new NewsNextError(value.code, value.message, value)
  }
  return response
}

export async function rssFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = new Request(input, init)
  request.headers.set("x-newsnext-format", "rss")
  return browserFetch(request)
}

declare function __sdkCall(method: string, input: unknown, id: string, timeout: number): Promise<{ result?: unknown, error?: { code: string, message: string, loginUrl?: string, diagnostics?: FeedFetchResult[] } }>
declare function __sdkCancel(id: string): void
declare function __sdkStream(request: string): {
  next: () => Promise<{ done: boolean, value?: unknown, error?: { code: string, message: string, loginUrl?: string, diagnostics?: FeedFetchResult[] } }>
  close: () => void
}
declare const __newsnextHost: {
  decodeText: (data: Uint8Array, encoding: string) => string
}

export function decodeText(data: Uint8Array, encoding: string): string {
  return __newsnextHost.decodeText(data, encoding)
}

let sequence = 0
export async function call(method: string, params: unknown, options: CallOptions = {}): Promise<any> {
  options.signal?.throwIfAborted()
  const id = String(++sequence)
  const abort = () => __sdkCancel(id)
  const pending = __sdkCall(method, params, id, options.timeoutMs ?? 60000)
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
export const transport: Parameters<typeof createClientWithTransport>[0] = async function* (request, options) {
  options.signal?.throwIfAborted()
  const prepared = prepareRequest(request, options.timeoutMs)
  if (Reflect.get(request, "method") !== "history.export") {
    yield await call("sdk.request", prepared.serialized, options)
    return
  }
  const stream = __sdkStream(prepared.serialized)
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
export const client = createClientWithTransport(transport, {}, browserFetch)
