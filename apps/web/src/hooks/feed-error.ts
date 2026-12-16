interface LoginRequiredError extends Error {
  code?: unknown
  loginUrl?: unknown
}
export function getFeedErrorCode(error: unknown): string | undefined {
  const code = error instanceof Error ? (error as LoginRequiredError).code : undefined
  return typeof code === "string" ? code : undefined
}
export function getLoginUrlFromError(error: unknown): string | undefined {
  if (!(error instanceof Error)) {
    return undefined
  }
  const loginUrl = (error as LoginRequiredError).loginUrl
  const code = (error as LoginRequiredError).code
  if (code === "FEED_LOGIN_REQUIRED" && typeof loginUrl === "string" && loginUrl.trim()) {
    return loginUrl.trim()
  }
  return undefined
}

export function isFeedConnectionReset(code?: string, message?: string): boolean {
  return code === "ECONNRESET" || /\b(?:ECONNRESET|connection reset by peer|WSAECONNRESET)\b/i.test(message ?? "")
}
