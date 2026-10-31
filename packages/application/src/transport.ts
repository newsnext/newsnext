import type { ApplicationData } from "./application/data"
import type { PersistedSettings } from "./settings/persisted-settings"

export interface ApplicationState {
  revision: number
  data: ApplicationData
  settings: PersistedSettings
}

export type ClientRequest
  = | { type: "call", method: string, params?: unknown }
    | { type: "insight", input: Record<string, unknown> }

export interface ClientEvent {
  name: string
  payload: unknown
}
