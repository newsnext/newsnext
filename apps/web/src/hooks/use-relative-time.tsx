import type { Accessor } from "solid-js"
import { createMemo, createSignal, onSettled } from "solid-js"
import { useI18n } from "./use-i18n"

const [minuteClock, setMinuteClock] = createSignal(Math.floor(Date.now() / 60000) * 60000)
const relativeTimeUnits = [[365 * 24 * 60 * 60 * 1000, "year"], [30 * 24 * 60 * 60 * 1000, "month"], [7 * 24 * 60 * 60 * 1000, "week"], [24 * 60 * 60 * 1000, "day"], [60 * 60 * 1000, "hour"], [60 * 1000, "minute"]] as const
function sampleClock(last: number) {
  return new Date(Math.max(last, Date.now()))
}
let subscribers = 0
let stopClock: (() => void) | undefined
function useClock() {
  onSettled(() => {
    if (subscribers++ === 0) {
      let timer: ReturnType<typeof setTimeout>
      const update = () => {
        setMinuteClock(Math.floor(Date.now() / 60000) * 60000)
        clearTimeout(timer)
        timer = setTimeout(update, 60000 - Date.now() % 60000 + 100)
      }
      const visible = () => {
        if (document.visibilityState === "visible")
          update()
      }
      update()
      document.addEventListener("visibilitychange", visible)
      window.addEventListener("focus", update)
      window.addEventListener("pageshow", update)
      stopClock = () => {
        clearTimeout(timer)
        document.removeEventListener("visibilitychange", visible)
        window.removeEventListener("focus", update)
        window.removeEventListener("pageshow", update)
      }
    }
    return () => {
      if (--subscribers === 0) {
        stopClock?.()
        stopClock = undefined
      }
    }
  })
  return minuteClock
}
let cachedFormatter: { locale: string, formatter: Intl.RelativeTimeFormat } | undefined

export function formatRelativeTime(date: number, now: Date, locale = "en-US", justNow = "Just now"): string {
  const difference = date - now.getTime()
  const magnitude = Math.abs(difference)
  const unit = relativeTimeUnits.find(([milliseconds]) => magnitude >= milliseconds)
  if (!unit)
    return justNow
  const [milliseconds, name] = unit
  const value = Math.round(magnitude / milliseconds) * Math.sign(difference)
  if (cachedFormatter?.locale !== locale) {
    cachedFormatter = {
      locale,
      formatter: new Intl.RelativeTimeFormat(locale, { numeric: "always", style: "narrow" }),
    }
  }
  const formatted = cachedFormatter.formatter.format(value, name)
  // CLDR spacing differs by locale and ICU version (zh-CN omits the space,
  // zh-TW includes it in some runtimes): normalize Chinese output to always
  // use a single space between the number and the unit.
  if (locale.startsWith("zh"))
    return formatted.replace(/^(\d+)\s*/, "$1 ")
  return formatted
}
export function useMinuteDate(): Accessor<Date> {
  const clock = useClock()
  return createMemo(() => sampleClock(clock()))
}
function useRelativeTime(options: {
  date: number
}): Accessor<string> {
  const clock = useClock()
  const i18n = useI18n()
  return createMemo(() => formatRelativeTime(options.date, sampleClock(clock()), i18n.locale, i18n.t("justNow")))
}
export function useRelativeTimes(dates: Accessor<readonly (number | undefined)[]>): Accessor<string[]> {
  const clock = useClock()
  const i18n = useI18n()
  return createMemo(() => {
    const values = dates()
    if (!values.length) return []
    const now = sampleClock(clock())
    const locale = i18n.locale
    const justNow = i18n.t("justNow")
    return values.map(date => date === undefined ? "" : formatRelativeTime(date, now, locale, justNow))
  })
}
export function RelativeTime(props: {
  date: number
}) {
  const text = useRelativeTime(props)
  return <>{text()}</>
}
