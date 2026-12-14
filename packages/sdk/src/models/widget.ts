import type { Static } from "typebox"
import type { widgetManifestDefinition, widgetTriggersDefinition } from "../schemas/widget"

export type WidgetDefinition = Static<typeof widgetManifestDefinition>
/** Events that update persisted Widget data. Manual execution is always available. */
export type WidgetTriggers = Static<typeof widgetTriggersDefinition>

export function widgetVisibleInterval(on?: WidgetTriggers): number | false {
  if (on && !on.visible) return false
  const value = on?.visible?.interval ?? "5m"
  const match = /^([1-9]\d*)([smhd])$/.exec(value)
  if (!match) throw new Error("Invalid Widget refresh interval")
  const milliseconds = Number(match[1]) * ({ s: 1000, m: 60000, h: 3600000, d: 86400000 }[match[2] as "s" | "m" | "h" | "d"] ?? 0)
  if (!Number.isSafeInteger(milliseconds) || milliseconds < 10000 || milliseconds > 365 * 86400000)
    throw new Error("Widget refresh interval must be between 10 seconds and 365 days")
  return milliseconds
}
