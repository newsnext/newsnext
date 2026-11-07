/**
 * Available theme colors from Tailwind CSS palette
 * Used for source theming and UI customization
 */
export const COLORS = [
  // Red & Pink
  "red",
  "pink",
  "fuchsia",

  // Purple
  "purple",
  "indigo",

  // Blue
  "blue",
  "cyan",

  // Green
  "teal",
  "green",

  // Orange
  "amber",
  "orange",

  // Gray
  "slate",
] as const

/** Available theme palette color. */
export type Color = typeof COLORS[number]
