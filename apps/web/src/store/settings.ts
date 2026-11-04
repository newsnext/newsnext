import type { LocalePreference } from "@newsnext/application/i18n/locale"
import type { LinkOpening } from "@newsnext/application/settings/persisted-settings"
import type { FeedIconSettings } from "@/lib/feed"
import type { PersistedDeviceState, PersistedSettings, SettingsTabId, ShortcutSettings } from "@/lib/settings"
import type { ThemeMode } from "@/lib/utils/swith-theme"
import { diffSettings } from "@newsnext/application/settings/settings-patch"
import { createStore, reconcile, snapshot, untrack } from "solid-js"
import { normalizePersistedDeviceState } from "@/lib/settings"
import { applicationState, daemonState } from "./daemon-state"
import { createLocalStorage } from "./local-storage"

type ValueUpdate<T> = T | ((current: T) => T)
const deviceStateKey = "newsnext-device-state"
const storage = createLocalStorage({ key: deviceStateKey, normalize: normalizePersistedDeviceState })
const [state, setState] = createStore({ device: storage.getItem(), saveError: false })
export const settingsSaveError = () => state.saveError
export const persistedSettings = () => applicationState().settings
export const persistedDeviceState = () => state.device
export async function setPersistedSettings(next: PersistedSettings): Promise<boolean> {
  const patch = diffSettings(persistedSettings(), next)
  setState((draft) => {
    draft.saveError = false
  })
  try {
    await daemonState.patchSettings(patch)
    return true
  } catch {
    setState((draft) => {
      draft.saveError = true
    })
    return false
  }
}
export function setPersistedDeviceState(next: PersistedDeviceState): void {
  storage.setItem(deviceStateKey, next)
  setState((draft) => {
    reconcile(next)(draft.device)
  })
}
storage.subscribe(deviceStateKey, (next) => {
  setState((draft) => {
    reconcile(next)(draft.device)
  })
})
function updateSettings(update: (draft: PersistedSettings) => PersistedSettings): Promise<boolean> {
  return setPersistedSettings(update(untrack(persistedSettings)))
}
export const themeMode = () => persistedSettings().appearance.themeMode
export const setThemeMode = (value: ThemeMode) => updateSettings(s => ({ ...s, appearance: { ...s.appearance, themeMode: value } }))
export const fontFamily = () => persistedSettings().appearance.fontFamily
export const setFontFamily = (value: string) => updateSettings(s => ({ ...s, appearance: { ...s.appearance, fontFamily: value } }))
export const fontSize = () => persistedSettings().appearance.fontSize
export const setFontSize = (value: number) => updateSettings(s => ({ ...s, appearance: { ...s.appearance, fontSize: value } }))
export const localePreference = () => persistedSettings().appearance.localePreference
export const setLocalePreference = (value: LocalePreference) => updateSettings(s => ({ ...s, appearance: { ...s.appearance, localePreference: value } }))
export const defaultBoardId = () => persistedSettings().general.defaultBoardId
export const linkOpening = () => persistedSettings().general.linkOpening
export const setLinkOpening = (value: LinkOpening) => updateSettings(s => ({ ...s, general: { ...s.general, linkOpening: value } }))
export const setDefaultBoardId = (update: ValueUpdate<string | null>) => updateSettings(s => ({ ...s, general: { ...s.general, defaultBoardId: typeof update === "function" ? update(s.general.defaultBoardId) : update } }))
export const feedIconSettings = () => persistedSettings().general.feedIcon
export const setFeedIconSettings = (value: FeedIconSettings) => updateSettings(s => ({ ...s, general: { ...s.general, feedIcon: value } }))
export const shortcutSettings = () => persistedSettings().shortcuts
export const setShortcutSettings = (update: ValueUpdate<ShortcutSettings>) => updateSettings(s => ({ ...s, shortcuts: typeof update === "function" ? update(s.shortcuts) : update }))
export const currentBoardId = () => state.device.currentBoardId
export function setCurrentBoardId(update: ValueUpdate<string>): void {
  setState((draft) => {
    const next = { ...snapshot(draft.device), currentBoardId: typeof update === "function" ? update(draft.device.currentBoardId) : update }
    storage.setItem(deviceStateKey, next)
    reconcile(next)(draft.device)
  })
}
export const settingsTab = () => state.device.settingsTab
export function setSettingsTab(value: SettingsTabId): void {
  setState((draft) => {
    const next = { ...snapshot(draft.device), settingsTab: value }
    storage.setItem(deviceStateKey, next)
    reconcile(next)(draft.device)
  })
}
