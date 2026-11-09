import { isThemeColor } from "@newsnext/sdk/models"
import { isDesktop, setDesktopIconColor } from "../desktop/index"

let desktopIcon: string | undefined
let request = 0

export function syncAppIcon(color: string, revision: number): void {
  if (!isThemeColor(color))
    return
  const link = document.querySelector<HTMLLinkElement>("link[rel~='icon'][type='image/svg+xml']")
  const href = `/icon/${color}.svg`
  if (link && link.getAttribute("href") !== href) {
    link.href = href
  }
  if (isDesktop() && desktopIcon !== color) {
    desktopIcon = color
    const current = ++request
    void setDesktopIconColor(color, revision).catch((error) => {
      if (request === current)
        desktopIcon = undefined
      console.error(error)
    })
  }
}
