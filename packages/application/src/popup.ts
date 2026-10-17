export const POPUP_REQUEST = "newsnext.popup.request"
export const POPUP_RECONNECT = "newsnext.popup.reconnect"
export const POPUP_ERROR = "newsnext.popup.error"
export const POPUP_STATE = "newsnext.popup.state"
export const POPUP_MIN_HEIGHT = 64
export const POPUP_MAX_HEIGHT = 600
export interface PopupRequest {
  type: typeof POPUP_REQUEST
  action: "app.open"
  settingsTab?: string
}
export interface PopupState {
  type: typeof POPUP_STATE
  height: number
  dark: boolean
}
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
export function isPopupRequest(value: unknown): value is PopupRequest {
  return record(value) && value.type === POPUP_REQUEST && value.action === "app.open"
    && (value.settingsTab === undefined || typeof value.settingsTab === "string")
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
