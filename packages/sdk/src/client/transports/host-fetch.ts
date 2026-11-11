import type { FeedFetchResult } from "../../models/developer.js"
import { NewsNextError } from "../protocol.js"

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
