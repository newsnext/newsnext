import type { SettingsTabId } from "@newsnext/application/settings/persisted-settings"
import { isDesktop, openDesktopSettings } from "../desktop/index"

export async function openSettings(tab: SettingsTabId = "general"): Promise<void> {
  if (isDesktop()) {
    await openDesktopSettings(tab)
    return
  }
  const url = new URL("/", location.origin)
  url.searchParams.set("settings", tab)
  window.open(url.href, "_blank", "noopener")
}
