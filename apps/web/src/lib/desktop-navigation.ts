import type { LinkOpening } from "@newsnext/application/settings/persisted-settings"

/** Resolve user link activation without changing the saved preference or the event. */
export function resolveDesktopLink(event: MouseEvent, preference: LinkOpening, page = location.href): { url: string, target: LinkOpening } | undefined {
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
  const external = url.protocol === "mailto:" || event.button === 1 || event.metaKey || event.ctrlKey || event.altKey
  const target = event.shiftKey ? preference === "peek" ? "system" : "peek" : preference
  return { url: url.href, target: external ? "system" : target }
}
