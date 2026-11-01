import { isDesktop } from "./desktop"
import { isExtensionPopup, popupRequest } from "./popup"

export async function openAppTab(settingsTab?: string): Promise<void> {
  if (isExtensionPopup()) {
    await popupRequest({ action: "app.open", settingsTab })
    return
  }
  const url = new URL(isDesktop() ? "index.html" : "/", location.href)
  if (settingsTab)
    url.searchParams.set("settings", settingsTab)
  if (isDesktop())
    location.assign(url.href)
  else
    window.open(url.href, "_blank", "noopener")
}
