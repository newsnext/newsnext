export function getFeedErrorCode(error: unknown): string | undefined {
  const code = error instanceof Error && "code" in error ? error.code : undefined
  return typeof code === "string" ? code : undefined
}
export function getLoginUrlFromError(error: unknown): string | undefined {
  if (!(error instanceof Error) || getFeedErrorCode(error) !== "FEED_LOGIN_REQUIRED" || !("loginUrl" in error)) return undefined
  const { loginUrl } = error
  if (typeof loginUrl !== "string") return undefined
  const url = URL.parse(loginUrl)
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password) return undefined
  return loginUrl.trim()
}

export function isFeedConnectionReset(code?: string, message?: string): boolean {
  return code === "ECONNRESET" || /\b(?:ECONNRESET|connection reset by peer|WSAECONNRESET)\b/i.test(message ?? "")
}
