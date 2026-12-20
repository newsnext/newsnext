export type FetchCode =
  | "BROWSER_NETWORK_TRANSIENT" | "BROWSER_FETCH_FAILED" | "BROWSER_PERMISSION_DENIED"
  | "BROWSER_INVALID_REQUEST" | "BROWSER_RESPONSE_TOO_LARGE" | "BROWSER_TAB_CLOSED"
  | "BROWSER_TAB_UNAVAILABLE" | "BROWSER_RENDER_FAILED" | "BROWSER_SELECTOR_NOT_FOUND"
  | "BROWSER_TIMEOUT" | "BROWSER_ABORTED"

export class BrowserFetchError extends Error {
  readonly code: FetchCode

  constructor(code: FetchCode, message: string) {
    super(message)
    this.code = code
  }
}

export function pageFailure({ code, message }: { code: FetchCode, message: string }) {
  // Only local checks may cross from the isolated world as preclassified failures.
  switch (code) {
    case "BROWSER_PERMISSION_DENIED":
    case "BROWSER_INVALID_REQUEST":
    case "BROWSER_RESPONSE_TOO_LARGE":
    case "BROWSER_RENDER_FAILED":
    case "BROWSER_SELECTOR_NOT_FOUND":
    case "BROWSER_TIMEOUT": return new BrowserFetchError(code, message)
    default: return new BrowserFetchError("BROWSER_FETCH_FAILED", "Invalid request tab result")
  }
}

// Browser fetch usually hides the reason for a TypeError, including CORS failures.
// Only an explicit transport code may make an upstream request retryable.
export function fetchFailure(error: unknown, fallback: FetchCode = "BROWSER_FETCH_FAILED") {
  if (error instanceof BrowserFetchError) return error
  const failure = error as { name?: string, message?: string, code?: unknown, cause?: { code?: unknown } } | null
  const message = failure?.message || "Browser request failed"
  switch (failure?.name) {
    case "TimeoutError": return new BrowserFetchError("BROWSER_TIMEOUT", message)
    case "AbortError": return new BrowserFetchError("BROWSER_ABORTED", message)
    case "SecurityError":
    case "NotAllowedError": return new BrowserFetchError("BROWSER_PERMISSION_DENIED", message)
  }
  const code = failure?.code ?? failure?.cause?.code
  if (code === "ETIMEDOUT") return new BrowserFetchError("BROWSER_TIMEOUT", message)
  if (code === "ECANCELED") return new BrowserFetchError("BROWSER_ABORTED", message)
  if (code === "EACCES" || code === "EPERM") return new BrowserFetchError("BROWSER_PERMISSION_DENIED", message)
  if (fallback === "BROWSER_FETCH_FAILED" && typeof code === "string" && ["ECONNRESET", "ECONNABORTED", "ECONNREFUSED", "EPIPE", "EAI_AGAIN", "EOF", "UNEXPECTED_EOF"].includes(code))
    return new BrowserFetchError("BROWSER_NETWORK_TRANSIENT", message)
  return new BrowserFetchError(fallback, message)
}
