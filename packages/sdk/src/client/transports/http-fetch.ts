import type { SdkTransport } from "../index.js"
import { NewsNextError } from "../protocol.js"

/** Metadata uses the authenticated SDK transport; HTTP carries the bytes. */
export function createHttpFetch(transport: SdkTransport): (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> {
  return async (input, init) => {
    const request = new Request(input, init)
    request.signal.throwIfAborted()
    let connection: { url: string, token: string } | undefined
    let count = 0
    for await (const value of transport({ method: "actions.execute", name: "developer.connectFetch", input: {
      url: request.url,
      method: request.method,
      headers: [...request.headers],
      credentials: request.credentials,
      redirect: request.redirect,
    } }, { signal: request.signal })) {
      connection = value as typeof connection
      count++
    }
    if (count !== 1 || !connection) throw new NewsNextError("SDK_PROTOCOL_ERROR", "Expected one HTTP connection")
    const address = new URL(connection.url)
    if (address.protocol !== "http:" || address.hostname !== "127.0.0.1" || address.pathname !== "/api/fetch" || address.username || address.password || address.search || address.hash)
      throw new NewsNextError("SDK_PROTOCOL_ERROR", "Invalid HTTP transport address")
    const body = request.body ? await request.arrayBuffer() : undefined
    if (body && body.byteLength > 16 * 1024 * 1024) throw new NewsNextError("INVALID_PARAMS", "Request body exceeds 16 MiB")
    const response = await globalThis.fetch(address, {
      method: "POST",
      body,
      headers: { "authorization": `Bearer ${connection.token}`, "content-type": "application/octet-stream" },
      signal: request.signal,
      credentials: "omit",
      redirect: "manual",
    })
    if (response.headers.get("x-newsnext-response") !== "1") {
      const frame = await response.json().catch(() => ({})) as { error?: { code: string, message: string } }
      throw new NewsNextError(frame.error?.code ?? "HTTP_TRANSPORT_FAILED", frame.error?.message ?? `HTTP transport failed (${response.status})`)
    }
    const url = decodeURIComponent(response.headers.get("x-newsnext-url") ?? "")
    const headers = new Headers(response.headers)
    headers.delete("x-newsnext-response")
    headers.delete("x-newsnext-url")
    const bodyless = request.method === "HEAD" || [204, 205, 304].includes(response.status)
    if (bodyless) await response.body?.cancel()
    const result = new Response(bodyless ? null : response.body, { status: response.status, statusText: response.statusText, headers })
    Object.defineProperties(result, { url: { value: url }, redirected: { value: request.url !== url } })
    return result
  }
}
