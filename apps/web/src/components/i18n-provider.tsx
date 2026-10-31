import type { PropsWithChildren } from "react"
import type { I18nRuntimeContextValue, Locale } from "@/lib/i18n"
import { resolveLocale } from "@newsnext/application/i18n/locale"
import { useAtomValueRawSync, useSetAtom } from "jotai"
import { useEffect, useLayoutEffect, useMemo, useState } from "react"
import { I18nextProvider } from "react-i18next"
import { isDesktop, setDesktopLocale } from "@/lib/desktop"
import { i18next, I18nRuntimeContext } from "@/lib/i18n"
import { localePreferenceAtom } from "@/store/settings"

function detectSystemLocale(): Locale {
  return resolveLocale(navigator.languages[0] ?? navigator.language)
}

export function I18nProvider({ children }: PropsWithChildren): React.JSX.Element {
  const preference = useAtomValueRawSync(localePreferenceAtom)
  const setPreference = useSetAtom(localePreferenceAtom)
  const [systemLocale, setSystemLocale] = useState<Locale>(detectSystemLocale)
  const locale = preference === "system" ? systemLocale : preference

  useEffect(() => {
    const update = () => setSystemLocale(detectSystemLocale())
    window.addEventListener("languagechange", update)
    return () => window.removeEventListener("languagechange", update)
  }, [])

  useLayoutEffect(() => {
    void i18next.changeLanguage(locale)
    document.documentElement.lang = locale
  }, [locale])

  useEffect(() => {
    if (isDesktop()) void setDesktopLocale(preference === "system" ? "" : preference).catch(console.error)
  }, [preference])

  const value = useMemo<I18nRuntimeContextValue>(() => ({
    locale,
    preference,
    setPreference,
  }), [locale, preference, setPreference])

  return (
    <I18nextProvider i18n={i18next}>
      <I18nRuntimeContext value={value}>{children}</I18nRuntimeContext>
    </I18nextProvider>
  )
}
