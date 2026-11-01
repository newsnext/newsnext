/** External links leave the trusted top-level document through the native host. */
export function openExternalLink(event: MouseEvent, open: (url: string) => void, page = location.href): void {
  if (event.defaultPrevented || (event.type === "click" ? event.button !== 0 : event.type !== "auxclick" || event.button !== 1))
    return
  const anchor = (event.target as Element | null)?.closest?.<HTMLAnchorElement>("a[href]")
  if (!anchor || anchor.hasAttribute("download"))
    return
  let url: URL
  try {
    url = new URL(anchor.href)
  } catch {
    return
  }
  if (!["http:", "https:", "mailto:"].includes(url.protocol))
    return
  const current = new URL(page)
  if (url.origin === current.origin && ["/", "/index.html"].includes(url.pathname))
    return
  event.preventDefault()
  open(url.href)
}
