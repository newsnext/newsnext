import type { FetchDefaults, FetchOptions } from "./fetch-options.js"
import { isBodyTimeout, readHTTPError, TimeoutError } from "./fetch-errors.js"
import { mergeOptions, prepareFetch } from "./fetch-options.js"
import { sendFetch } from "./transports/host-fetch.js"

export type { FetchOptions } from "./fetch-options.js"

export interface FetchResponse extends Promise<Response> {
  json: <T = unknown>() => Promise<T>
  text: () => Promise<string>
  arrayBuffer: () => Promise<ArrayBuffer>
}

export interface FetchInstance {
  (input: RequestInfo | URL, options?: FetchOptions): FetchResponse
  extend: (defaults: FetchOptions) => FetchInstance
}

async function execute({ request, send, timeout, retry, throwHttpErrors }: ReturnType<typeof prepareFetch>, invocation?: string) {
  const response = await sendFetch(send, request, timeout, retry, invocation)
  if (request.signal.aborted) {
    void response.body?.cancel().catch(() => {})
    request.signal.throwIfAborted()
  }
  if (!response.ok && throwHttpErrors) throw await readHTTPError(request, response)
  return response
}

function instance(defaults: FetchDefaults, invocation?: string): FetchInstance {
  function fetch(input: RequestInfo | URL, options: FetchOptions = {}) {
    let request: Request
    // Normalize synchronously, but report invalid options through the same promise as transport errors.
    async function run() {
      const prepared = prepareFetch(input, defaults, options)
      request = prepared.request
      return execute(prepared, invocation)
    }
    const pending = run()
    // Keep the original Response and its single-use body for callers that await fetch.
    async function read<T>(consume: (response: Response) => Promise<T>): Promise<T> {
      const response = await pending
      try {
        return await consume(response)
      } catch (error) {
        request.signal.throwIfAborted()
        if (isBodyTimeout(error)) throw new TimeoutError(request)
        throw error
      }
    }
    return Object.assign(pending, {
      json: <T = unknown>() => read(response => response.json() as Promise<T>),
      text: () => read(response => response.text()),
      arrayBuffer: () => read(response => response.arrayBuffer()),
    })
  }
  fetch.extend = (options: FetchOptions) => instance(mergeOptions(defaults, options), invocation)
  return fetch
}

/** Keep the host routing token out of user-supplied headers and error objects. */
export function pluginFetch(fetch: typeof globalThis.fetch, signal: AbortSignal, invocation: string): FetchInstance {
  return instance({ fetch, signal }, invocation)
}

export function createFetch(defaults: FetchOptions = {}): FetchInstance {
  return instance(mergeOptions({}, defaults))
}
