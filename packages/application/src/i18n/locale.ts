export const LOCALE_PREFERENCES = ["system", "en", "zh-CN", "zh-TW"] as const
export type LocalePreference = typeof LOCALE_PREFERENCES[number]
export type Locale = Exclude<LocalePreference, "system">

export function isLocalePreference(value: unknown): value is LocalePreference {
  return LOCALE_PREFERENCES.some(locale => locale === value)
}

export function resolveLocale(language: string): Locale {
  if (/^zh-(?:TW|HK|MO)\b/iu.test(language)) return "zh-TW"
  if (/^zh\b/iu.test(language)) return "zh-CN"
  return "en"
}
