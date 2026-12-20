import { readBoundedBody } from "@newsnext/shared/response-body"

const maxErrorBytes = 64 * 1024

class FetchError extends Error {
  declare readonly request: Request

  constructor(message: string, request: Request) {
    super(`${message} (${request.method} ${new URL(request.url).origin})`)
    // Request URLs, headers and bodies can contain credentials.
    Object.defineProperty(this, "request", { value: request })
  }
}

export class HTTPError extends FetchError {
  declare readonly response: Response
  declare readonly data: unknown
  readonly truncated: boolean

  constructor(response: Response, request: Request, data?: unknown, truncated = false) {
    super(`HTTP ${response.status}`, request)
    this.name = "HTTPError"
    Object.defineProperties(this, { response: { value: response }, data: { value: data } })
    this.truncated = truncated
  }
}

export class TimeoutError extends FetchError {
  constructor(request: Request) {
    super("Request timed out", request)
    this.name = "TimeoutError"
  }
}

export function isBodyTimeout(error: unknown) {
  return error instanceof TypeError && (error.cause as { code?: string })?.code === "ETIMEDOUT"
}

function errorData(bytes: Uint8Array, headers: Headers): unknown {
  if (!bytes.length) return undefined
  const type = headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase()
  const json = type?.endsWith("/json") || type?.endsWith("+json")
  if (type && !json && !type.startsWith("text/") && !/[/+](xml|javascript|x-www-form-urlencoded)$/.test(type)) return bytes
  const text = new TextDecoder().decode(bytes)
  if (json) {
    try {
      return JSON.parse(text)
    } catch {
      // Preserve malformed JSON as text for the caller.
    }
  }
  return text
}

/** Drain the host stream once. A partial body must never masquerade as a complete response. */
export async function readHTTPError(request: Request, response: Response): Promise<HTTPError> {
  const { signal } = request
  if (!response.body) {
    signal.throwIfAborted()
    return new HTTPError(response, request)
  }
  const bytes = await readBoundedBody(response.body, maxErrorBytes, signal).catch((error: unknown) => {
    signal.throwIfAborted()
    if (isBodyTimeout(error)) throw new TimeoutError(request)
    return undefined
  })
  signal.throwIfAborted()
  const snapshot = new Response(bytes ?? null, response)
  Object.defineProperties(snapshot, {
    url: { value: response.url },
    redirected: { value: response.redirected },
    type: { value: response.type },
  })
  return new HTTPError(snapshot, request, bytes ? errorData(bytes, response.headers) : undefined, bytes === null)
}

export function isHTTPError(error: unknown): error is HTTPError {
  return error instanceof HTTPError
}
export function isTimeoutError(error: unknown): error is TimeoutError {
  return error instanceof TimeoutError
}
