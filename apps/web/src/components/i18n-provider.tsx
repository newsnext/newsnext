import type { JSX } from "@solidjs/web"
import type { ParentProps } from "solid-js"
import type { I18nRuntimeContextValue, Locale } from "@/lib/i18n"
import { resolveLocale } from "@newsnext/application/i18n/locale"
import { createEffect, createMemo, createSignal, onSettled } from "solid-js"
import { isDesktop, setDesktopLocale } from "@/lib/desktop/index"
import { i18next, I18nRuntimeContext } from "@/lib/i18n"
import { localePreference as storeLocalePreference, setLocalePreference as storeSetLocalePreference } from "@/store/settings"

function detectSystemLocale(): Locale {
  return resolveLocale(navigator.languages[0] ?? navigator.language)
}
export function I18nProvider(props: ParentProps): JSX.Element {
  const preference = storeLocalePreference
  const setPreference = storeSetLocalePreference
  const [systemLocale, setSystemLocale] = createSignal<Locale>(detectSystemLocale())
  const locale = createMemo(() => resolveLocale(preference() === "system" ? systemLocale() : preference()))
  onSettled(() => {
    const update = () => setSystemLocale(detectSystemLocale())
    window.addEventListener("languagechange", update)
    return () => window.removeEventListener("languagechange", update)
  })
  createEffect(() => [locale()] as const, ([currentLocale]) => {
    void i18next.changeLanguage(currentLocale)
    document.documentElement.lang = currentLocale
  })
  createEffect(() => [preference()] as const, ([currentPreference]) => {
    if (isDesktop())
      void setDesktopLocale(currentPreference === "system" ? "" : currentPreference).catch(console.error)
  })
  const value: I18nRuntimeContextValue = { get locale() {
    return locale()
  }, get preference() {
    return preference()
  }, setPreference }
  return (
    <>
      <I18nRuntimeContext value={value}>{props.children}</I18nRuntimeContext>
    </>
  )
}
