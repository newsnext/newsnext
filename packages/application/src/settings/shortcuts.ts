import type { HotkeyChord as Hotkey } from "@tanstack/hotkeys"

export interface ShortcutSettings {
  search: Hotkey | null
  toggleNextLayer: Hotkey | null
}

export type ShortcutId = keyof ShortcutSettings

interface ShortcutDefinition {
  description: string
  label: string
}

export const SHORTCUT_DEFINITIONS: Record<ShortcutId, ShortcutDefinition> = {
  search: {
    description: "Open or close LiveCard search.",
    label: "Search",
  },
  toggleNextLayer: {
    description: "Switch between LiveCards and Next Layer.",
    label: "Toggle Next Layer",
  },
}

export const DEFAULT_SHORTCUT_SETTINGS = {
  search: "Mod+K",
  toggleNextLayer: "Space",
} satisfies ShortcutSettings
