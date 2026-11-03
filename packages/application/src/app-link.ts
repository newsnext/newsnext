const APP_ORIGIN = "https://newsnext.invalid"

export function isAppHref(value: unknown): value is string {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//"))
    return false
  try {
    const url = new URL(value, APP_ORIGIN)
    const path = decodeURIComponent(value.split(/[?#]/, 1)[0]!)
    return url.origin === APP_ORIGIN && !path.startsWith("//") && !path.includes("\\")
  } catch {
    return false
  }
}

export function toAppDeepLink(href: string, scheme: string): string {
  if (!isAppHref(href))
    throw new Error("Invalid application route")
  return `${scheme}://${href}`
}
