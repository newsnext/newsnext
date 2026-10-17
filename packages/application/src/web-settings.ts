import type { ClientEvent } from "./transport"

export interface WebAccessSettings {
  port: number
  portManaged: boolean
  enabled: boolean
  lanAccess: boolean
  requirePassword: boolean
  hasPassword: boolean
  localAddress: string
  addresses: string[]
  readonly: boolean
  hostManaged: boolean
}

export interface WebAccessUpdate {
  port?: number
  enabled?: boolean
  lanAccess: boolean
  requirePassword: boolean
  password?: string
}

export const WEB_SERVER_CHANGED = "app.webServerChanged"

export function isWebPort(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 65535
}

export function isWebServerChange(event: ClientEvent): event is ClientEvent & { payload: { port: number } } {
  if (event.name !== WEB_SERVER_CHANGED || !event.payload || typeof event.payload !== "object") return false
  return isWebPort((event.payload as { port?: unknown }).port)
}

export interface WebPortCheck {
  port: number
  available: boolean
  reason?: "inUse" | "permissionDenied" | "unavailable"
}
