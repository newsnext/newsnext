import type { FeedFetchResult } from "../../models/developer.js"
import { TimeoutError } from "../fetch-errors.js"
import { NewsNextError } from "../protocol.js"

// Each VM has one entry point. Capture its transport before loading user code.
let nativeHostFetch: typeof fetch | undefined

export function takeHostFetch() {
  nativeHostFetch = globalThis.fetch
  Object.defineProperty(globalThis, "fetch", { value: undefined, writable: false, configurable: false })
  return nativeHostFetch
}

export async function sendFetch(send: (request: Request) => Promise<Response>, request: Request, timeout: number | false, retries?: number, invocation?: string): Promise<Response> {
  if (send !== nativeHostFetch) return send(request)
  // Do not expose private routing headers on HTTPError.request.
  const outgoing = new Request(request)
  // An empty retry field selects the Go transport's default. Zero disables retries.
  outgoing.headers.set("x-newsnext-fetch-policy", `${timeout || 0},${retries ?? ""}`)
  if (invocation === undefined) outgoing.headers.delete("x-newsnext-invocation")
  else outgoing.headers.set("x-newsnext-invocation", invocation)
  const response = await send(outgoing)
  const failure = response.headers.get("x-newsnext-error")
  if (failure) {
    await response.body?.cancel()
    const value = JSON.parse(failure) as { code: string, message: string, loginUrl?: string, diagnostics?: FeedFetchResult[] }
    if (value.code === "TIMEOUT" || value.code === "BROWSER_TIMEOUT") throw new TimeoutError(request)
    throw new NewsNextError(value.code, value.message, value)
  }
  return response
}
