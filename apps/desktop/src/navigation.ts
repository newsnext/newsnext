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

/** Route link activation before WebView navigation rules can discard it. */
export function openExternalLink(event: MouseEvent, open: (url: string) => void): void {
  if (event.defaultPrevented
    || (event.type === "click" ? event.button !== 0 : event.type !== "auxclick" || event.button !== 1)) {
    return
  }
  const anchor = (event.target as Element | null)?.closest?.<HTMLAnchorElement>("a[href]")
  if (!anchor || anchor.hasAttribute("download")) return
  const url = externalUrl(anchor.href)
  if (!url) return
  event.preventDefault()
  open(url)
}
