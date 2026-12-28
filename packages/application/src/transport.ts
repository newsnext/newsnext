import type { ApplicationData } from "@newsnext/sdk/models"
import type { PersistedSettings } from "./settings/persisted-settings"

export interface ApplicationState {
  revision: number
  data: ApplicationData
  settings: PersistedSettings
}

export type ApplicationSettingsUpdate = Pick<ApplicationState, "revision" | "settings">
