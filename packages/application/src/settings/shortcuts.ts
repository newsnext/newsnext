import type { HotkeyChord as Hotkey } from "@tanstack/hotkeys"
import { normalizeHotkey, validateHotkey } from "@tanstack/hotkeys"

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

export const SHORTCUT_ORDER: readonly ShortcutId[] = [
  "search",
  "toggleNextLayer",
]

export const DEFAULT_SHORTCUT_SETTINGS = {
  search: "Mod+K",
  toggleNextLayer: "Space",
} satisfies ShortcutSettings

export function normalizeShortcutSettings(value: unknown): ShortcutSettings {
  if (!isRecord(value)) {
    return { ...DEFAULT_SHORTCUT_SETTINGS }
  }

  return {
    search: normalizeHotkeyValue(
      value.search,
      DEFAULT_SHORTCUT_SETTINGS.search,
    ),
    toggleNextLayer: normalizeHotkeyValue(
      value.toggleNextLayer,
      DEFAULT_SHORTCUT_SETTINGS.toggleNextLayer,
    ),
  }
}

function normalizeHotkeyValue(value: unknown, fallback: Hotkey | null): Hotkey | null {
  if (value === null) {
    return null
  }
  if (typeof value !== "string" || !validateHotkey(value).valid) {
    return fallback
  }
  const normalized = normalizeHotkey(value)
  if (typeof normalized !== "string") return fallback
  const parts = normalized.split("+")
  const key = parts.at(-1)!
  const aliases: Record<string, string> = { esc: "Escape", escape: "Escape", space: "Space", spacebar: "Space", return: "Enter", del: "Delete" }
  parts[parts.length - 1] = aliases[key.toLowerCase()] ?? key
  return parts.join("+") as Hotkey
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}
