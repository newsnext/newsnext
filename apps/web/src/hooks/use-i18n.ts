import { useContext } from "solid-js"
import { i18next, I18nRuntimeContext } from "@/lib/i18n"

export function useI18n() {
  const context = useContext(I18nRuntimeContext)
  if (!context)
    throw new Error("useI18n must be used within I18nProvider")
  return { get locale() {
    return context.locale
  }, get preference() {
    return context.preference
  }, setPreference: context.setPreference, get t() {
    return i18next.getFixedT(context.locale)
  } }
}
