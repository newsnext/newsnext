import { isThemeColor } from "@newsnext/sdk/models"

export function syncAppIcon(color: string): void {
  if (!isThemeColor(color))
    return
  const link = document.querySelector<HTMLLinkElement>("link[rel~='icon'][type='image/svg+xml']")
  const href = `/icon/${color}.svg`
  if (link && link.getAttribute("href") !== href) {
    link.href = href
  }
}
