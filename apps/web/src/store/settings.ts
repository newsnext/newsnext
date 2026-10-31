import type { LocalePreference } from "@newsnext/application/i18n/locale"
import type { FeedIconSettings } from "@/lib/feed"
import type {
  PersistedDeviceState,
  PersistedSettings,
  SettingsTabId,
  ShortcutSettings,
} from "@/lib/settings"
import type { ThemeMode } from "@/lib/utils/swith-theme"
import { diffSettings } from "@newsnext/application/settings/settings-patch"
import { atom } from "jotai"
import { atomWithStorage } from "jotai/utils"
import { createDefaultPersistedDeviceState, normalizePersistedDeviceState } from "@/lib/settings"
import { applicationStateAtom, daemonState } from "./daemon-state"
import { createLocalStorage } from "./local-storage"

type SettingsValueUpdate<Value> = Value | ((current: Value) => Value)

const deviceStateKey = "newsnext-device-state"
const deviceStateStorage = createLocalStorage({
  key: deviceStateKey,
  normalize: normalizePersistedDeviceState,
})

export const settingsSaveErrorAtom = atom(false)

export const persistedSettingsAtom = atom(
  get => get(applicationStateAtom).settings,
  async (get, set, next: PersistedSettings): Promise<boolean> => {
    const patch = diffSettings(get(applicationStateAtom).settings, next)
    set(settingsSaveErrorAtom, false)
    try {
      await daemonState.patchSettings(patch)
      return true
    } catch {
      set(settingsSaveErrorAtom, true)
      return false
    }
  },
)

export const persistedDeviceStateAtom = atomWithStorage<PersistedDeviceState>(
  deviceStateKey,
  createDefaultPersistedDeviceState(),
  deviceStateStorage,
  { getOnInit: true },
)

export const themeModeAtom = atom(
  get => get(persistedSettingsAtom).appearance.themeMode,
  (get, set, themeMode: ThemeMode) => {
    const settings = get(persistedSettingsAtom)
    set(persistedSettingsAtom, {
      ...settings,
      appearance: { ...settings.appearance, themeMode },
    })
  },
)

export const defaultBoardIdAtom = atom(
  get => get(persistedSettingsAtom).general.defaultBoardId,
  (get, set, update: SettingsValueUpdate<string | null>) => {
    const settings = get(persistedSettingsAtom)
    const defaultBoardId = typeof update === "function"
      ? update(settings.general.defaultBoardId)
      : update
    set(persistedSettingsAtom, {
      ...settings,
      general: { ...settings.general, defaultBoardId },
    })
  },
)

export const feedIconSettingsAtom = atom(
  get => get(persistedSettingsAtom).general.feedIcon,
  (get, set, feedIcon: FeedIconSettings) => {
    const settings = get(persistedSettingsAtom)
    set(persistedSettingsAtom, {
      ...settings,
      general: { ...settings.general, feedIcon },
    })
  },
)

export const shortcutSettingsAtom = atom(
  get => get(persistedSettingsAtom).shortcuts,
  (get, set, update: SettingsValueUpdate<ShortcutSettings>) => {
    const settings = get(persistedSettingsAtom)
    const shortcuts = typeof update === "function"
      ? update(settings.shortcuts)
      : update
    set(persistedSettingsAtom, { ...settings, shortcuts })
  },
)

export const currentBoardIdAtom = atom(
  get => get(persistedDeviceStateAtom).currentBoardId,
  (get, set, update: SettingsValueUpdate<string>) => {
    const state = get(persistedDeviceStateAtom)
    const currentBoardId = typeof update === "function"
      ? update(state.currentBoardId)
      : update
    set(persistedDeviceStateAtom, { ...state, currentBoardId })
  },
)

export const localePreferenceAtom = atom(
  get => get(persistedSettingsAtom).appearance.localePreference,
  (get, set, localePreference: LocalePreference) => {
    const settings = get(persistedSettingsAtom)
    set(persistedSettingsAtom, {
      ...settings,
      appearance: { ...settings.appearance, localePreference },
    })
  },
)

export const settingsTabAtom = atom(
  get => get(persistedDeviceStateAtom).settingsTab,
  (get, set, settingsTab: SettingsTabId) => {
    const state = get(persistedDeviceStateAtom)
    set(persistedDeviceStateAtom, { ...state, settingsTab })
  },
)
