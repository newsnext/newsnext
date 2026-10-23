import type { SettingsTabId } from "@newsnext/application/settings/persisted-settings"
import { isSettingsTabId } from "@newsnext/application/settings/persisted-settings"
import { openAppTab } from "../app-tab"
import { isExtensionPopup } from "../popup"

const OPEN_SETTINGS_INTENT_KEY = "newsnext-open-settings"

function requestSettingsOpen(tab: SettingsTabId): void {
  localStorage.setItem(OPEN_SETTINGS_INTENT_KEY, tab)
}

export async function openSettings(tab: SettingsTabId = "general"): Promise<void> {
  if (!isExtensionPopup()) requestSettingsOpen(tab)
  await openAppTab(tab)
}

export function consumeSettingsOpenRequest(): SettingsTabId | undefined {
  const url = new URL(location.href)
  const requestedTab = url.searchParams.get("settings")
  if (isSettingsTabId(requestedTab)) {
    url.searchParams.delete("settings")
    history.replaceState(history.state, "", url.href)
    localStorage.removeItem(OPEN_SETTINGS_INTENT_KEY)
    return requestedTab
  }
  const storedTab = localStorage.getItem(OPEN_SETTINGS_INTENT_KEY)
  localStorage.removeItem(OPEN_SETTINGS_INTENT_KEY)
  if (isSettingsTabId(storedTab)) return storedTab
}

export function subscribeToSettingsOpenRequests(
  listener: (tab: SettingsTabId) => void,
): () => void {
  const openRequestedTab = (tab: unknown): void => {
    if (!isSettingsTabId(tab)) {
      return
    }

    localStorage.removeItem(OPEN_SETTINGS_INTENT_KEY)
    listener(tab)
  }
  const handleStorage = (event: StorageEvent): void => {
    if (event.storageArea === localStorage && event.key === OPEN_SETTINGS_INTENT_KEY) {
      openRequestedTab(event.newValue)
    }
  }
  const handleDesktopRequest = (): void => listener("general")
  window.addEventListener("storage", handleStorage)
  window.addEventListener("newsnext:open-settings", handleDesktopRequest)
  return () => {
    window.removeEventListener("storage", handleStorage)
    window.removeEventListener("newsnext:open-settings", handleDesktopRequest)
  }
}
