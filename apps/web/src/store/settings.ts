import { createDefaultPersistedDeviceState, normalizePersistedDeviceState } from "@newsnext/application/settings/persisted-settings"
import { createSignal, untrack } from "solid-js"
import { getDaemonBackend } from "@/lib/daemon"
import { applicationState } from "./daemon-state"

export const persistedSettings = () => applicationState().settings
export const themeMode = () => persistedSettings().appearance.themeMode
export const fontFamily = () => persistedSettings().appearance.fontFamily
export const layoutDensity = () => persistedSettings().appearance.layoutDensity
export const fontSize = () => persistedSettings().appearance.fontSize
export const localePreference = () => persistedSettings().appearance.localePreference
export const defaultBoardId = () => persistedSettings().general.defaultBoardId
export const blockRules = () => persistedSettings().general.blockRules
export const feedIconSettings = () => persistedSettings().general.feedIcon
export const shortcutSettings = () => persistedSettings().shortcuts

// Remember the last visit per daemon. A different tab's visit never changes the active route.
const backend = getDaemonBackend()
const deviceKey = backend === location.origin ? "newsnext-device-state" : `newsnext-device-state:${backend}`

function readRecentBoard(value: string | null) {
  try {
    return normalizePersistedDeviceState(value && JSON.parse(value)).currentBoardId
  } catch {
    return ""
  }
}

const [recentBoardId, setRecentBoardId] = createSignal(readRecentBoard(localStorage.getItem(deviceKey)))
export { recentBoardId }

window.addEventListener("storage", (event) => {
  if (event.storageArea === localStorage && event.key === deviceKey)
    setRecentBoardId(readRecentBoard(event.newValue))
})

export function rememberBoardId(id: string) {
  if (untrack(recentBoardId) === id) return
  localStorage.setItem(deviceKey, JSON.stringify(createDefaultPersistedDeviceState(id)))
  setRecentBoardId(id)
}
