import { isAppHref } from "@newsnext/application/app-link"
import { isRadarWindow, openAppFromRadar } from "./radar/window"

export async function openApp(href = "/"): Promise<void> {
  if (!isAppHref(href))
    throw new Error("Invalid application route")
  if (isRadarWindow()) {
    await openAppFromRadar(href)
    return
  }
  const url = new URL(href, location.origin)
  window.open(url.href, "_blank", "noopener")
}
