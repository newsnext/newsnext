import type { SettingsTabId } from "@newsnext/application/settings/persisted-settings"
import { toAppDeepLink } from "@newsnext/application/app-link"
import { getDaemonDeepLinkScheme, isLoopbackDaemon } from "../daemon"

export async function openSettings(tab: SettingsTabId = "general"): Promise<void> {
  if (!isLoopbackDaemon()) return
  location.assign(toAppDeepLink(`/settings/${tab}`, getDaemonDeepLinkScheme()))
}
