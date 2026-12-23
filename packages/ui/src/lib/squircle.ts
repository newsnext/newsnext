// Keep complete utility names visible to Tailwind in every build.
export const squircleClasses = {
  mark: "curve-mark",
  option: "curve-option",
  popup: "curve-popup",
  row: "curve-row",
  panel: "curve-panel",
  result: "curve-result",
  shell: "curve-shell",
  command: "curve-command",
  island: "curve-island",
} as const
export type SquircleRadius = keyof typeof squircleClasses
