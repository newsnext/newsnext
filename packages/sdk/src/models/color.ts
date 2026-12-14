import type { Color } from "@newsnext/shared/theme"
import { COLORS } from "@newsnext/shared/theme"

export { COLORS } from "@newsnext/shared/theme"
export type { Color } from "@newsnext/shared/theme"

export function isThemeColor(value: unknown): value is Color {
  return typeof value === "string" && COLORS.includes(value as Color)
}
