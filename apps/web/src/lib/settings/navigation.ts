import type { SettingsTabId } from "@newsnext/application/settings/persisted-settings"
import { toAppDeepLink } from "@newsnext/application/app-link"
import { getDaemonDeepLinkScheme } from "../daemon"
import { isDesktop, openDesktopSettings } from "../desktop/index"

export async function openSettings(tab: SettingsTabId = "general"): Promise<void> {
  if (isDesktop()) {
    await openDesktopSettings(tab)
    return
  }
  location.assign(toAppDeepLink(`/settings/${tab}`, getDaemonDeepLinkScheme()))
}
