import type { KyInstance, Options } from "ky"
import type { FetchRequest, FetchResponse } from "./models/developer.js"
import { FEED_REQUEST_RETRY_COUNT, FEED_REQUEST_TIMEOUT_MS } from "@newsnext/shared/constants"
import ky from "ky"

export { HTTPError, isHTTPError, isTimeoutError, TimeoutError } from "ky"
export type { Options as FetchOptions, KyInstance } from "ky"

const baseFetch = ky.create({
  credentials: "include",
  fetch: (input, init) => globalThis.fetch(input, init),
  timeout: FEED_REQUEST_TIMEOUT_MS,
  retry: {
    afterStatusCodes: [429, 503],
    backoffLimit: FEED_REQUEST_TIMEOUT_MS,
    jitter: true,
    limit: FEED_REQUEST_RETRY_COUNT,
    maxRetryAfter: FEED_REQUEST_TIMEOUT_MS,
    methods: ["get"],
    statusCodes: [429, 500, 502, 503, 504],
  },
})

/** Shared HTTP defaults for SDK requests and Feed loaders. */
export function createFetch(options: Options = {}): KyInstance {
  return baseFetch.extend(options)
}

/** Adapts a binary-safe host transport to ky's fetch interface. */
export function createFetchAdapter(
  send: (request: FetchRequest, signal: AbortSignal) => Promise<FetchResponse>,
): NonNullable<Options["fetch"]> {
  return async (input, init) => {
    const request = new Request(input, init)
    request.signal.throwIfAborted()
    let body: string | undefined
    if (!["GET", "HEAD"].includes(request.method)) {
      const bytes = new Uint8Array(await request.arrayBuffer())
      let binary = ""
      for (let offset = 0; offset < bytes.length; offset += 8192) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
      }
      body = btoa(binary)
    }
    const value = await send({
      url: request.url,
      method: request.method,
      headers: [...request.headers],
      credentials: request.credentials,
      redirect: request.redirect,
      body,
    }, request.signal)
    request.signal.throwIfAborted()
    const bytes = request.method === "HEAD" || [204, 205, 304].includes(value.status)
      ? null
      : Uint8Array.from(atob(value.body), character => character.charCodeAt(0))
    const response = new Response(bytes, { status: value.status, statusText: value.statusText, headers: value.headers })
    Object.defineProperties(response, {
      url: { value: value.url },
      redirected: { value: value.url !== request.url },
    })
    return response
  }
}
