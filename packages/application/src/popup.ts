export const POPUP_REQUEST = "newsnext.popup.request"
export const POPUP_ERROR = "newsnext.popup.error"
export const POPUP_STATE = "newsnext.popup.state"
export const POPUP_MIN_HEIGHT = 64
export const POPUP_MAX_HEIGHT = 600
export interface PopupPermissions {
  origins?: string[]
  permissions?: "cookies"[]
}
export type PopupRequest = {
  type: typeof POPUP_REQUEST
} & ({
  action: "permissions.contains" | "permissions.request"
  request: PopupPermissions
} | {
  action: "app.open"
  settingsTab?: string
})
export interface PopupState {
  type: typeof POPUP_STATE
  height: number
  dark: boolean
}
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
export function isPopupRequest(value: unknown): value is PopupRequest {
  if (!record(value) || value.type !== POPUP_REQUEST)
    return false
  if (value.action === "app.open")
    return value.settingsTab === undefined || typeof value.settingsTab === "string"
  if ((value.action !== "permissions.contains" && value.action !== "permissions.request") || !record(value.request))
    return false
  const { origins, permissions } = value.request
  return (origins === undefined || (Array.isArray(origins) && origins.length <= 64 && origins.every(origin => typeof origin === "string" && /^(?:https?|\*):\/\/\S+\/\*$/.test(origin))))
    && (permissions === undefined || (Array.isArray(permissions) && permissions.every(permission => permission === "cookies")))
}
export function isPopupState(value: unknown): value is PopupState {
  return record(value) && value.type === POPUP_STATE && typeof value.dark === "boolean" && typeof value.height === "number" && Number.isFinite(value.height) && value.height >= POPUP_MIN_HEIGHT && value.height <= POPUP_MAX_HEIGHT
}
export function isPopupError(value: unknown): value is {
  type: typeof POPUP_ERROR
  message: string
} {
  return record(value) && value.type === POPUP_ERROR && typeof value.message === "string"
}
