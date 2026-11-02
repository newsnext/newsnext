/** Ordinary links use Peek; modified clicks and mail links use the default browser. */
export function openDesktopLink(event: MouseEvent, open: (url: string, external: boolean) => void, page = location.href): void {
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
  open(url.href, url.protocol === "mailto:" || event.button === 1 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
}
