import type { FeedIconSettings } from "../feed/icon"
import type { AppearanceSettings } from "./appearance"
import type { ShortcutSettings } from "./shortcuts"
import type { Static } from "typebox"
import * as Type from "typebox"
import {
  DEFAULT_FEED_ICON_SETTINGS,
} from "../feed/icon"
import { createDefaultAppearanceSettings } from "./appearance"
import { DEFAULT_SHORTCUT_SETTINGS } from "./shortcuts"

export { DEFAULT_FONT_SIZE, MAX_FONT_SIZE, MIN_FONT_SIZE } from "./appearance"
export type LayoutDensity = AppearanceSettings["layoutDensity"]

export const PERSISTED_SETTINGS_VERSION = 1

export const SETTINGS_TABS = ["general", "appearance", "shortcuts", "blocking", "webAccess", "browser", "data", "developer", "about"] as const
export type SettingsTabId = typeof SETTINGS_TABS[number]

export const blockRulesSchema = Type.Array(Type.Object({
  text: Type.String({ minLength: 1, maxLength: 256 }),
  regex: Type.Optional(Type.Boolean()),
  field: Type.Enum(["title", "content", "info", "all"]),
  scope: Type.Enum(["all", "source", "feed", "liveCard", "cardTitle"]),
  target: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
  targetRegex: Type.Optional(Type.Boolean()),
}, { additionalProperties: false }), { maxItems: 500 })

export type BlockRule = Static<typeof blockRulesSchema>[number]

export interface PersistedSettings {
  appearance: AppearanceSettings
  general: {
    blockRules: BlockRule[]
    defaultBoardId: string | null
    feedIcon: FeedIconSettings
  }
  shortcuts: ShortcutSettings
  version: typeof PERSISTED_SETTINGS_VERSION
}

export interface PersistedDeviceState {
  currentBoardId: string
  version: typeof PERSISTED_SETTINGS_VERSION
}

export function createDefaultPersistedSettings(): PersistedSettings {
  return {
    appearance: createDefaultAppearanceSettings(),
    general: {
      blockRules: [],
      defaultBoardId: null,
      feedIcon: { ...DEFAULT_FEED_ICON_SETTINGS },
    },
    shortcuts: { ...DEFAULT_SHORTCUT_SETTINGS },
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
