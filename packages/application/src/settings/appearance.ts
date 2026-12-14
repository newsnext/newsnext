import type { Static } from "typebox"
import { COLORS } from "@newsnext/shared/theme"
import * as Type from "typebox"
import { LOCALE_PREFERENCES } from "../i18n/locale"

export const DEFAULT_FONT_SIZE = 16
export const MIN_FONT_SIZE = 12
export const MAX_FONT_SIZE = 24

export const appearanceSettingsSchema = Type.Object({
  localePreference: Type.Enum(LOCALE_PREFERENCES, { default: "system" }),
  themeMode: Type.Enum(["system", "light", "dark"], { default: "system" }),
  fontFamily: Type.String({ default: "", maxLength: 200 }),
  fontSize: Type.Integer({ default: DEFAULT_FONT_SIZE, minimum: MIN_FONT_SIZE, maximum: MAX_FONT_SIZE }),
  layoutDensity: Type.Enum(["comfortable", "standard", "compact"], { default: "compact" }),
  rememberBoardScrollPosition: Type.Boolean({ default: true, defaultWhenMissing: true }),
  timelineScrollAnchoring: Type.Boolean({ default: true, defaultWhenMissing: true }),
  appIconColor: Type.Enum(COLORS, { default: "red" }),
}, { additionalProperties: false })

export type AppearanceSettings = Static<typeof appearanceSettingsSchema>

const defaults = Object.fromEntries(Object.entries(appearanceSettingsSchema.properties).map(([key, schema]) => {
  if (!("default" in schema)) throw new Error(`Missing default for appearance setting ${key}`)
  return [key, schema.default]
})) as AppearanceSettings

export function createDefaultAppearanceSettings(): AppearanceSettings {
  return { ...defaults }
}
