import type { SettingsTabId } from "@newsnext/application/settings/persisted-settings"
import type { StaticMessageKey } from "@/lib/i18n"

export const SETTINGS_TABS = [
  { id: "general", labelKey: "general" },
  { id: "appearance", labelKey: "appearance" },
  { id: "notifications", labelKey: "notifications" },
  { id: "shortcuts", labelKey: "shortcuts" },
  { id: "sources", labelKey: "sources" },
  { id: "connections", labelKey: "integration" },
  { id: "data", labelKey: "data" },
  { id: "about", labelKey: "about" },
] as const satisfies ReadonlyArray<{ id: SettingsTabId, labelKey: StaticMessageKey }>
