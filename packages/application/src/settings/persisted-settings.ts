import type { FeedIconService, FeedIconSettings } from "../feed/icon"
import type { LocalePreference } from "../i18n/locale"
import type { ShortcutSettings } from "./shortcuts"
import {
  DEFAULT_FEED_ICON_SETTINGS,
} from "../feed/icon"
import { isLocalePreference } from "../i18n/locale"
import { DEFAULT_SHORTCUT_SETTINGS, normalizeShortcutSettings } from "./shortcuts"

type ThemeMode = "system" | "light" | "dark"
export type LinkOpening = "peek" | "system"

export const PERSISTED_SETTINGS_VERSION = 1
export const DEFAULT_FONT_SIZE = 16
export const MIN_FONT_SIZE = 12
export const MAX_FONT_SIZE = 24

export type SettingsTabId = "general" | "appearance" | "sources" | "connections" | "data"

export interface PersistedSettings {
  appearance: {
    localePreference: LocalePreference
    themeMode: ThemeMode
    fontFamily: string
    fontSize: number
  }
  general: {
    defaultBoardId: string | null
    linkOpening: LinkOpening
    feedIcon: FeedIconSettings
  }
  shortcuts: ShortcutSettings
  version: typeof PERSISTED_SETTINGS_VERSION
}

export interface PersistedDeviceState {
  currentBoardId: string
  settingsTab: SettingsTabId
  version: typeof PERSISTED_SETTINGS_VERSION
}

export function createDefaultPersistedSettings(): PersistedSettings {
  return {
    appearance: {
      localePreference: "system",
      themeMode: "system",
      fontFamily: "",
      fontSize: DEFAULT_FONT_SIZE,
    },
    general: {
      defaultBoardId: null,
      linkOpening: "peek",
      feedIcon: { ...DEFAULT_FEED_ICON_SETTINGS },
    },
    shortcuts: { ...DEFAULT_SHORTCUT_SETTINGS },
    version: PERSISTED_SETTINGS_VERSION,
  }
}

export function createDefaultPersistedDeviceState(currentBoardId = ""): PersistedDeviceState {
  return {
    currentBoardId,
    settingsTab: "general",
    version: PERSISTED_SETTINGS_VERSION,
  }
}

export function normalizePersistedSettings(value: unknown): PersistedSettings {
  const defaults = createDefaultPersistedSettings()
  if (!isRecord(value) || value.version !== PERSISTED_SETTINGS_VERSION) {
    return defaults
  }

  const appearance = isRecord(value.appearance) ? value.appearance : undefined
  const general = isRecord(value.general) ? value.general : undefined
  return {
    appearance: {
      localePreference: isLocalePreference(appearance?.localePreference)
        ? appearance.localePreference
        : defaults.appearance.localePreference,
      themeMode: isThemeMode(appearance?.themeMode)
        ? appearance.themeMode
        : defaults.appearance.themeMode,
      fontFamily: isFontFamily(appearance?.fontFamily) ? appearance.fontFamily.trim() : defaults.appearance.fontFamily,
      fontSize: isFontSize(appearance?.fontSize) ? appearance.fontSize : defaults.appearance.fontSize,
    },
    general: {
      defaultBoardId: typeof general?.defaultBoardId === "string"
        ? general.defaultBoardId
        : general?.defaultBoardId === null
          ? null
          : defaults.general.defaultBoardId,
      linkOpening: general?.linkOpening === "system" ? "system" : defaults.general.linkOpening,
      feedIcon: normalizeFeedIconSettings(
        general?.feedIcon,
        defaults.general.feedIcon,
      ),
    },
    shortcuts: normalizeShortcutSettings(value.shortcuts),
    version: PERSISTED_SETTINGS_VERSION,
  }
}

export function normalizePersistedDeviceState(value: unknown): PersistedDeviceState {
  const defaults = createDefaultPersistedDeviceState()
  if (!isRecord(value) || value.version !== PERSISTED_SETTINGS_VERSION) {
    return defaults
  }

  return {
    currentBoardId: typeof value.currentBoardId === "string"
      ? value.currentBoardId
      : defaults.currentBoardId,
    settingsTab: isSettingsTabId(value.settingsTab)
      ? value.settingsTab
      : defaults.settingsTab,
    version: PERSISTED_SETTINGS_VERSION,
  }
}

export function isSettingsTabId(value: unknown): value is SettingsTabId {
  return value === "general"
    || value === "appearance"
    || value === "sources"
    || value === "connections"
    || value === "data"
}

export function isFontFamily(value: unknown): value is string {
  return typeof value === "string" && value.length <= 200 && !/\p{Cc}/u.test(value)
}

function isFontSize(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= MIN_FONT_SIZE && value <= MAX_FONT_SIZE
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function normalizeFeedIconSettings(
  value: unknown,
  fallback: FeedIconSettings,
): FeedIconSettings {
  if (!isRecord(value)) {
    return { ...fallback }
  }

  return {
    source: isFeedIconService(value.source) ? value.source : fallback.source,
    template: typeof value.template === "string" ? value.template : fallback.template,
  }
}

function isFeedIconService(value: unknown): value is FeedIconService {
  return value === "faviconIm"
    || value === "google"
    || value === "vemetric"
    || value === "duckDuckGo"
    || value === "custom"
}

function isThemeMode(value: unknown): value is ThemeMode {
  return value === "light" || value === "dark" || value === "system"
}
