/** Native navigation rules apply to iframe documents as well as the main view. */
export function desktopNavigationRules(backend?: string, developmentUrl?: string): string[] {
  return ["^*", "views://web/*", ...(developmentUrl ? [developmentUrl, `${developmentUrl}index.html*`, `${developmentUrl}insights/*`] : []), ...(backend ? [`${new URL(backend).origin}/insights/*`] : [])]
}

/** Electrobun injects custom preloads into every frame; only the app owns RPC. */
export function desktopPreload(source: string, developmentUrl?: string): string {
  const development = developmentUrl
    ? ` || (window.location.origin === ${JSON.stringify(new URL(developmentUrl).origin)} && (window.location.pathname === "/" || window.location.pathname === "/index.html"))`
    : ""
  return `if (window === window.top && ((window.location.protocol === "views:" && window.location.host === "web")${development})) {\n${source}\n}`
}

export function desktopDevelopmentUrl(value: string | undefined, packaged: boolean): string | undefined {
  if (packaged || !value) return
  const url = new URL(value)
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
    || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("NEWSNEXT_DEV_WEB_URL must be a loopback HTTP origin")
  }
  return `${url.origin}/`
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
export function openExternalLink(event: MouseEvent, open: (url: string) => void, developmentUrl?: string): void {
  if (event.defaultPrevented
    || (event.type === "click" ? event.button !== 0 : event.type !== "auxclick" || event.button !== 1)) {
    return
  }
  const anchor = (event.target as Element | null)?.closest?.<HTMLAnchorElement>("a[href]")
  if (!anchor || anchor.hasAttribute("download")) return
  const url = externalUrl(anchor.href)
  if (!url) return
  if (developmentUrl && new URL(url).origin === new URL(developmentUrl).origin
    && ["/", "/index.html"].includes(new URL(url).pathname)) {
    return
  }
  event.preventDefault()
  open(url)
}
