import { normalizePersistedDeviceState } from "@newsnext/application/settings/persisted-settings"
import { createStore, reconcile, snapshot } from "solid-js"
import { applicationState } from "./daemon-state"
import { createLocalStorage } from "./local-storage"

type ValueUpdate<T> = T | ((current: T) => T)
const deviceStateKey = "newsnext-device-state"
const storage = createLocalStorage({ key: deviceStateKey, normalize: normalizePersistedDeviceState })
const [state, setState] = createStore({ device: storage.getItem() })
export const persistedSettings = () => applicationState().settings
storage.subscribe(deviceStateKey, (next) => {
  setState((draft) => {
    reconcile(next)(draft.device)
  })
})
export const themeMode = () => persistedSettings().appearance.themeMode
export const fontFamily = () => persistedSettings().appearance.fontFamily
export const layoutDensity = () => persistedSettings().appearance.layoutDensity
export const fontSize = () => persistedSettings().appearance.fontSize
export const localePreference = () => persistedSettings().appearance.localePreference
export const defaultBoardId = () => persistedSettings().general.defaultBoardId
export const linkOpening = () => persistedSettings().general.linkOpening
export const feedIconSettings = () => persistedSettings().general.feedIcon
export const shortcutSettings = () => persistedSettings().shortcuts
export const currentBoardId = () => state.device.currentBoardId
export function setCurrentBoardId(update: ValueUpdate<string>): void {
  setState((draft) => {
    const next = { ...snapshot(draft.device), currentBoardId: typeof update === "function" ? update(draft.device.currentBoardId) : update }
    storage.setItem(deviceStateKey, next)
    reconcile(next)(draft.device)
  })
}
