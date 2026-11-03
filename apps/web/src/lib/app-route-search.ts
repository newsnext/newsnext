import type { SettingsTabId } from "@newsnext/application/settings/persisted-settings"
import type { BoardLayer } from "@newsnext/sdk/models"
import { isSettingsTabId } from "@newsnext/application/settings/persisted-settings"

export interface AppRouteSearch {
  layer?: BoardLayer
  settings?: SettingsTabId
}

export function validateAppRouteSearch(search: Record<string, unknown>): AppRouteSearch {
  return {
    layer: search.layer === "now" || search.layer === "next" ? search.layer : undefined,
    settings: isSettingsTabId(search.settings) ? search.settings : undefined,
  }
}
