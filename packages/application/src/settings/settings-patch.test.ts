import { describe, expect, it } from "vitest"
import { createDefaultPersistedSettings } from "./persisted-settings"
import { applySettingsPatch, diffSettings } from "./settings-patch"

describe("settings patches", () => {
  it("merges independent edits from clients that read the same old settings", () => {
    const initial = createDefaultPersistedSettings()
    const theme = structuredClone(initial)
    theme.appearance.themeMode = "dark"
    const icon = structuredClone(initial)
    icon.general.feedIcon.template = "https://example.com/{hostname}"
    const shortcuts = structuredClone(initial)
    shortcuts.shortcuts.search = null
    const result = [theme, icon, shortcuts].reduce((current, next) => applySettingsPatch(current, diffSettings(initial, next)), initial)
    expect(result.appearance.themeMode).toBe("dark")
    expect(result.general.feedIcon).toEqual({ ...initial.general.feedIcon, template: icon.general.feedIcon.template })
    expect(result.shortcuts).toEqual({ ...initial.shortcuts, search: null })
    expect(diffSettings(result, result)).toEqual({})
  })

  it("rejects unknown fields and invalid values instead of resetting settings", () => {
    const initial = createDefaultPersistedSettings()
    for (const patch of [{ version: 0 }, { appearance: { themeMode: "invalid" } }, { shortcuts: { search: 1 } }, { general: { feedIcon: { source: "invalid" } } }, { general: { defaultBoardId: false } }, { appearance: { localePreference: "fr" } }, { unknown: {} }]) {
      expect(() => applySettingsPatch(initial, patch)).toThrow("Invalid settings patch")
    }
    expect(initial).toEqual(createDefaultPersistedSettings())
  })

  it("shares typography without overwriting concurrent appearance edits", () => {
    const initial = createDefaultPersistedSettings()
    const family = structuredClone(initial)
    family.appearance.fontFamily = "PingFang SC"
    const size = structuredClone(initial)
    size.appearance.fontSize = 20
    const current = applySettingsPatch(initial, { appearance: { themeMode: "dark", localePreference: "zh-CN" } })
    const result = [family, size].reduce((settings, next) => applySettingsPatch(settings, diffSettings(initial, next)), current)
    expect(result.appearance).toEqual({ themeMode: "dark", localePreference: "zh-CN", fontFamily: "PingFang SC", fontSize: 20 })
    for (const fontSize of [11, 25, 16.5, "20", null])
      expect(() => applySettingsPatch(result, { appearance: { fontSize } })).toThrow("Invalid settings patch")
    for (const fontFamily of ["a\nb", "\u0000", "x".repeat(201)])
      expect(() => applySettingsPatch(result, { appearance: { fontFamily } })).toThrow()
    expect(result.appearance.fontSize).toBe(20)
  })

  it("persists the link preference without overwriting concurrent general settings", () => {
    const initial = createDefaultPersistedSettings()
    expect(initial.general.linkOpening).toBe("peek")
    const edited = structuredClone(initial)
    edited.general.linkOpening = "system"
    const patch = diffSettings(initial, edited)
    expect(patch).toEqual({ general: { linkOpening: "system" } })
    const current = applySettingsPatch(initial, { general: { feedIcon: { source: "google" } } })
    expect(applySettingsPatch(current, patch).general).toEqual({ ...current.general, linkOpening: "system" })
    expect(() => applySettingsPatch(current, { general: { linkOpening: "invalid" } })).toThrow("Invalid settings patch")
  })
})
