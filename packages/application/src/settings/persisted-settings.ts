import type { Color } from "@newsnext/shared/theme"
import type { FeedIconSettings } from "../feed/icon"
import type { LocalePreference } from "../i18n/locale"
import type { ShortcutSettings } from "./shortcuts"
import {
  DEFAULT_FEED_ICON_SETTINGS,
} from "../feed/icon"
import { DEFAULT_SHORTCUT_SETTINGS } from "./shortcuts"

type ThemeMode = "system" | "light" | "dark"
export type LayoutDensity = "comfortable" | "standard" | "compact"
export type LinkOpening = "peek" | "system"

export const PERSISTED_SETTINGS_VERSION = 1
export const DEFAULT_FONT_SIZE = 16
export const MIN_FONT_SIZE = 12
export const MAX_FONT_SIZE = 24

export type SettingsTabId = "general" | "appearance" | "notifications" | "shortcuts" | "sources" | "connections" | "data" | "about"

export interface PersistedSettings {
  appearance: {
    localePreference: LocalePreference
    themeMode: ThemeMode
    fontFamily: string
    fontSize: number
    layoutDensity: LayoutDensity
    timelineScrollAnchoring: boolean
    appIconColor: Color
  }
  general: {
    defaultBoardId: string | null
    linkOpening: LinkOpening
    feedIcon: FeedIconSettings
  }
  shortcuts: ShortcutSettings
  desktop: {
    zoom: number
    readerSites: Record<string, boolean>
  }
  version: typeof PERSISTED_SETTINGS_VERSION
}

export interface PersistedDeviceState {
  currentBoardId: string
  version: typeof PERSISTED_SETTINGS_VERSION
}

export function createDefaultPersistedSettings(): PersistedSettings {
  return {
    appearance: {
      localePreference: "system",
      themeMode: "system",
      fontFamily: "",
      fontSize: DEFAULT_FONT_SIZE,
      layoutDensity: "compact",
      timelineScrollAnchoring: true,
      appIconColor: "red",
    },
    general: {
      defaultBoardId: null,
      linkOpening: "peek",
      feedIcon: { ...DEFAULT_FEED_ICON_SETTINGS },
    },
    shortcuts: { ...DEFAULT_SHORTCUT_SETTINGS },
    desktop: { zoom: 1, readerSites: {} },
    version: PERSISTED_SETTINGS_VERSION,
  }
}

export function createDefaultPersistedDeviceState(currentBoardId = ""): PersistedDeviceState {
  return {
    currentBoardId,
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
    version: PERSISTED_SETTINGS_VERSION,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
