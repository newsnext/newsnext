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

/** Fixed layout units, shared by Tailwind, embedded Widgets and native views. */
export const SPACING = 4
export const INSET_STEPS = {
  popup: 1,
  shell: 2,
  panel: 2,
  reading: 4,
  page: 6,
} as const
export const BOARD_GAP_STEPS = {
  compact: 6,
  standard: 10,
  comfortable: 14,
} as const
export const RADIUS_STEPS = {
  shell: 6,
  popup: 3,
  mark: 1,
} as const
