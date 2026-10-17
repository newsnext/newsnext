/** Native navigation rules apply to iframe documents as well as the main view. */
export function desktopNavigationRules(backend?: string): string[] {
  return ["^*", "views://web/*", ...(backend ? [`${new URL(backend).origin}/insights/*`] : [])]
}

/** Electrobun injects custom preloads into every frame; only the app owns RPC. */
export function desktopPreload(source: string): string {
  return `if (window === window.top && window.location.protocol === "views:" && window.location.host === "web") {\n${source}\n}`
}

export function externalUrl(value: unknown): string | undefined {
  if (typeof value !== "string")
    return
  try {
    const url = new URL(value)
    if (["http:", "https:", "mailto:"].includes(url.protocol))
      return url.href
  } catch {}
}
