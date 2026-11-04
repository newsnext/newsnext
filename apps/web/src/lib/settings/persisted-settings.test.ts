import {
  createDefaultPersistedDeviceState,
  createDefaultPersistedSettings,
  normalizePersistedDeviceState,
  normalizePersistedSettings,
} from "@newsnext/application/settings/persisted-settings"
import { DEFAULT_SHORTCUT_SETTINGS } from "@newsnext/application/settings/shortcuts"
import { describe, expect, it } from "vitest"

describe("persisted settings", () => {
  it("normalizes shared font settings without changing other appearance preferences", () => {
    const appearance = { themeMode: "dark", localePreference: "zh-CN", fontFamily: "  PingFang SC  ", fontSize: 18 }
    expect(normalizePersistedSettings({ version: 1, appearance }).appearance).toEqual({ ...appearance, fontFamily: "PingFang SC" })
    for (const fontSize of [12, 24])
      expect(normalizePersistedSettings({ version: 1, appearance: { ...appearance, fontSize } }).appearance.fontSize).toBe(fontSize)
    for (const fontSize of [undefined, 11, 25, 16.5, "18", Number.NaN, Number.POSITIVE_INFINITY])
      expect(normalizePersistedSettings({ version: 1, appearance: { ...appearance, fontFamily: "a\nb", fontSize } }).appearance).toEqual({ themeMode: "dark", localePreference: "zh-CN", fontFamily: "", fontSize: 16 })
  })

  it("defaults missing link preferences to Peek and preserves the system browser preference", () => {
    for (const linkOpening of [undefined, "invalid", null]) {
      expect(normalizePersistedSettings({ version: 1, general: { linkOpening } }).general.linkOpening).toBe("peek")
    }
    expect(normalizePersistedSettings({ version: 1, general: { linkOpening: "system" } }).general.linkOpening).toBe("system")
  })
  it("normalizes invalid imported fields to their defaults", () => {
    const settings = normalizePersistedSettings({
      appearance: { themeMode: "sepia" },
      general: {
        defaultBoardId: 42,
        feedIcon: { source: "unknown", template: false },
      },
      version: 99,
    })

    expect(settings).toEqual(createDefaultPersistedSettings())
  })

  it("normalizes keyboard shortcuts", () => {
    expect(normalizePersistedSettings({
      shortcuts: { search: "Mod+F", toggleNextLayer: "Mod+Shift+L" },
      version: 1,
    }).shortcuts).toEqual({
      ...DEFAULT_SHORTCUT_SETTINGS,
      search: "Mod+F",
      toggleNextLayer: "Mod+Shift+L",
    })
    expect(normalizePersistedSettings({
      shortcuts: { toggleNextLayer: null },
      version: 1,
    }).shortcuts.toggleNextLayer).toBeNull()
    expect(normalizePersistedSettings({
      shortcuts: { search: "esc" },
      version: 1,
    }).shortcuts.search).toBe("Escape")
    expect(normalizePersistedSettings({
      shortcuts: { search: "Not+A+Hotkey", toggleNextLayer: "Not+A+Hotkey" },
      version: 1,
    }).shortcuts).toEqual(DEFAULT_SHORTCUT_SETTINGS)
  })

  it("normalizes invalid device-only fields", () => {
    expect(normalizePersistedDeviceState({
      currentBoardId: 42,
      settingsTab: "advanced",
      version: 1,
    })).toEqual(createDefaultPersistedDeviceState())
  })

  it.each(["appearance", "connections"])("keeps the current settings category: %s", (settingsTab) => {
    expect(normalizePersistedDeviceState({ settingsTab, version: 1 }).settingsTab).toBe(settingsTab)
  })

  it("rejects unknown categories without losing the current Board", () => {
    expect(normalizePersistedDeviceState({ currentBoardId: "board", settingsTab: "unknown", version: 1 })).toEqual({ currentBoardId: "board", settingsTab: "general", version: 1 })
  })

  it("normalizes the synchronized locale preference", () => {
    expect(normalizePersistedSettings({
      appearance: { localePreference: "zh-TW" },
      version: 1,
    }).appearance.localePreference).toBe("zh-TW")
    expect(normalizePersistedSettings({
      appearance: { localePreference: "fr" },
      version: 1,
    }).appearance.localePreference).toBe("system")
  })
})
