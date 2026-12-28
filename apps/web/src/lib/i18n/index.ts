import type { Locale, LocalePreference } from "@newsnext/application/i18n/locale"
import i18next from "i18next"
import { createContext } from "solid-js"
import { en } from "./resources/en"
import { zhCN } from "./resources/zh-CN"
import { zhTW } from "./resources/zh-TW"

export type { Locale } from "@newsnext/application/i18n/locale"
const resources = {
  "en": { translation: en },
  "zh-CN": { translation: zhCN },
  "zh-TW": { translation: zhTW },
} as const
declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "translation"
    returnNull: false
    resources: typeof resources.en
  }
}
void i18next
  .init({
    defaultNS: "translation",
    fallbackLng: "en",
    initAsync: false,
    interpolation: { escapeValue: false },
    lng: "en",
    ns: ["translation"],
    resources,
    returnNull: false,
    supportedLngs: ["en", "zh-CN", "zh-TW"],
  })
export { i18next }
export interface I18nRuntimeContextValue {
  locale: Locale
  preference: LocalePreference
}
export const I18nRuntimeContext = createContext<I18nRuntimeContextValue | null>(null)
