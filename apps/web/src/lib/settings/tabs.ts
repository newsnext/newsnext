import type { StaticMessageKey } from "@/lib/i18n"
import type { SettingsTabId } from "@/lib/settings"

export const SETTINGS_TABS = [
  { id: "general", labelKey: "general" },
  { id: "appearance", labelKey: "appearance" },
  { id: "sources", labelKey: "sources" },
  { id: "connections", labelKey: "integration" },
  { id: "data", labelKey: "data" },
] as const satisfies ReadonlyArray<{ id: SettingsTabId, labelKey: StaticMessageKey }>
