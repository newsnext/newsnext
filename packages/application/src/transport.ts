import type { ApplicationData } from "./application/data"
import type { PersistedSettings } from "./settings/persisted-settings"

export interface ApplicationState {
  revision: number
  data: ApplicationData
  settings: PersistedSettings
}

export type ApplicationSettingsUpdate = Pick<ApplicationState, "revision" | "settings">
