import type { SettingsTabId } from "@newsnext/application/settings/persisted-settings"
import { isDesktop, openDesktopSettings } from "../desktop"
import { openApp } from "../open-app"

export async function openSettings(tab: SettingsTabId = "general"): Promise<void> {
  if (isDesktop()) {
    await openDesktopSettings(tab)
    return
  }
  await openApp(`/?settings=${tab}`)
}
