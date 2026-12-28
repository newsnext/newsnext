import type { HotkeyChord } from "@tanstack/hotkeys"

export interface ShortcutSettings {
  search: HotkeyChord | null
  toggleNextLayer: HotkeyChord | null
}

export const DEFAULT_SHORTCUT_SETTINGS = {
  search: "Mod+K",
  toggleNextLayer: "Space",
} satisfies ShortcutSettings
