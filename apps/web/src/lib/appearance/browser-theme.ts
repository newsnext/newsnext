export function syncBrowserTheme(): void {
  const meta = document.querySelector<HTMLMetaElement>("meta[name='theme-color']")
  if (!meta)
    return
  const color = getComputedStyle(document.body).backgroundColor
  if (meta.content !== color)
    meta.content = color
}
