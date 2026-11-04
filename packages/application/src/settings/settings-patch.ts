import type { Static, TProperties } from "typebox"
import type { PersistedSettings } from "./persisted-settings"
import { validateHotkey } from "@tanstack/hotkeys"
import Type from "typebox"
import Value from "typebox/value"
import { isFontFamily, MAX_FONT_SIZE, MIN_FONT_SIZE, normalizePersistedSettings } from "./persisted-settings"

const optionalObject = <T extends TProperties>(properties: T) => Type.Partial(Type.Object(properties), { additionalProperties: false })
const nullableString = Type.Union([Type.String(), Type.Null()])
const patchSchema = optionalObject({
  appearance: optionalObject({
    localePreference: Type.Union([Type.Literal("system"), Type.Literal("en"), Type.Literal("zh-CN"), Type.Literal("zh-TW")]),
    themeMode: Type.Union([Type.Literal("system"), Type.Literal("light"), Type.Literal("dark")]),
    fontFamily: Type.String({ maxLength: 200 }),
    fontSize: Type.Integer({ minimum: MIN_FONT_SIZE, maximum: MAX_FONT_SIZE }),
  }),
  general: optionalObject({
    defaultBoardId: nullableString,
    linkOpening: Type.Union([Type.Literal("peek"), Type.Literal("system")]),
    feedIcon: optionalObject({
      source: Type.Union([Type.Literal("faviconIm"), Type.Literal("google"), Type.Literal("vemetric"), Type.Literal("duckDuckGo"), Type.Literal("custom")]),
      template: Type.String(),
    }),
  }),
  shortcuts: optionalObject({ search: nullableString, toggleNextLayer: nullableString }),
})

export type SettingsPatch = Static<typeof patchSchema>

export function applySettingsPatch(current: PersistedSettings, patch: unknown): PersistedSettings {
  if (!Value.Check(patchSchema, patch)) throw new Error("Invalid settings patch")
  if (patch.appearance?.fontFamily !== undefined && !isFontFamily(patch.appearance.fontFamily)) throw new Error("Invalid font family")
  for (const hotkey of Object.values(patch.shortcuts ?? {})) {
    if (hotkey !== null && !validateHotkey(hotkey).valid) throw new Error("Invalid shortcut")
  }
  return normalizePersistedSettings({
    version: current.version,
    appearance: { ...current.appearance, ...patch.appearance },
    general: { ...current.general, ...patch.general, feedIcon: { ...current.general.feedIcon, ...patch.general?.feedIcon } },
    shortcuts: { ...current.shortcuts, ...patch.shortcuts },
  })
}

function changed<T extends object>(before: T, after: T): Partial<T> {
  return Object.fromEntries(Object.entries(after).filter(([key, value]) => value !== before[key as keyof T])) as Partial<T>
}

export function diffSettings(before: PersistedSettings, after: PersistedSettings): SettingsPatch {
  const appearance = changed(before.appearance, after.appearance)
  const shortcuts = changed(before.shortcuts, after.shortcuts)
  const feedIcon = changed(before.general.feedIcon, after.general.feedIcon)
  const general = {
    ...(before.general.linkOpening !== after.general.linkOpening ? { linkOpening: after.general.linkOpening } : {}),
    ...(before.general.defaultBoardId !== after.general.defaultBoardId ? { defaultBoardId: after.general.defaultBoardId } : {}),
    ...(Object.keys(feedIcon).length ? { feedIcon } : {}),
  }
  return {
    ...(Object.keys(appearance).length ? { appearance } : {}),
    ...(Object.keys(general).length ? { general } : {}),
    ...(Object.keys(shortcuts).length ? { shortcuts } : {}),
  }
}
