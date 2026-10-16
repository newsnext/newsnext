import { isExtensionPopup, popupRequest } from "./popup"

export async function openAppTab(settingsTab?: string): Promise<void> {
  if (isExtensionPopup()) {
    await popupRequest({ action: "app.open", settingsTab })
    return
  }
  const url = new URL("/", location.origin)
  if (settingsTab) url.searchParams.set("settings", settingsTab)
  window.open(url.href, "_blank", "noopener")
}
