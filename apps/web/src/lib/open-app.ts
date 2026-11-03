import { isAppHref } from "@newsnext/application/app-link"
import { isExtensionPopup, popupRequest } from "./popup"

export async function openApp(href = "/"): Promise<void> {
  if (!isAppHref(href))
    throw new Error("Invalid application route")
  if (isExtensionPopup()) {
    await popupRequest({ action: "app.open", href })
    return
  }
  const url = new URL(href, location.origin)
  window.open(url.href, "_blank", "noopener")
}
