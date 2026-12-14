/** Protocol between the Web host and sandboxed Widget views. */
/** Host validates sender window/port; host helpers stay out of the SDK exports. */
export const WIDGET_SDK_PORT = "newsnext.widget.sdk"
export const WIDGET_STATUS_MESSAGE = "newsnext.widget.status"
export const WIDGET_SIZE_MESSAGE = "newsnext.widget.size"
/** Custom Widget views report their own empty or malformed status to the host. `message: null` clears it; the host renders it in the shared status layer. */
export interface WidgetStatusMessage {
  type: typeof WIDGET_STATUS_MESSAGE
  version: 1
  message: string | null
}
/** Custom Widget views report their content height so the host can size the iframe. Document must not scroll; the content panel owns scrolling. */
export interface WidgetSizeMessage {
  type: typeof WIDGET_SIZE_MESSAGE
  version: 1
  height: number
}
/** In-iframe SDK requests sent to the Web host over a MessagePort. */
export interface WidgetSdkRequest {
  type: typeof WIDGET_SDK_PORT
  version: 1
  request: Record<string, unknown>
}
/** Grid span of a Widget placement in half-LiveCard grid units, sent with data messages. */
export interface WidgetLayoutSpan {
  width: number
  height: number
}
export function isWidgetSdkRequest(value: unknown): value is WidgetSdkRequest {
  return isRecord(value)
    && value.type === WIDGET_SDK_PORT
    && value.version === 1
    && isRecord(value.request)
}
export function isWidgetStatus(value: unknown): value is WidgetStatusMessage {
  return isRecord(value)
    && value.type === WIDGET_STATUS_MESSAGE
    && value.version === 1
    && (value.message === null || typeof value.message === "string")
}
export function isWidgetSize(value: unknown): value is WidgetSizeMessage {
  return isRecord(value)
    && value.type === WIDGET_SIZE_MESSAGE
    && value.version === 1
    && typeof value.height === "number"
    && Number.isFinite(value.height)
    && value.height >= 0
}
export function isWidgetSdkControl(value: unknown): value is {
  type: "next" | "cancel"
} {
  return isRecord(value) && (value.type === "next" || value.type === "cancel")
}
export function sdkErrorFrame(error: unknown): object {
  const code = isRecord(error) && typeof error.code === "string"
    ? error.code
    : "SDK_REQUEST_FAILED"
  return {
    version: 1,
    type: "error",
    error: { code, message: error instanceof Error ? error.message : String(error), ...(isRecord(error) && typeof error.loginUrl === "string" ? { loginUrl: error.loginUrl } : {}) },
  }
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

/** A custom view opts links into the host's existing news-item preview. */
export type WidgetPreviewMessage = {
  type: "newsnext.widget.preview"
  version: 1
} & (
  | { action: "enter", query: string, index: number, revision: number, url: string, rect: { x: number, y: number, width: number, height: number } }
  | { action: "leave" }
  | { action: "dismiss" }
)

export function isWidgetPreviewMessage(value: unknown): value is WidgetPreviewMessage {
  if (!isRecord(value) || value.type !== "newsnext.widget.preview" || value.version !== 1) return false
  if (value.action === "leave" || value.action === "dismiss") return true
  if (value.action !== "enter" || typeof value.url !== "string" || value.url.length > 8192
    || typeof value.query !== "string" || !value.query.trim() || value.query.length > 128
    || typeof value.index !== "number" || !Number.isInteger(value.index) || value.index < 0 || value.index >= 10000
    || typeof value.revision !== "number" || !Number.isSafeInteger(value.revision) || value.revision < 0
    || !isRecord(value.rect)) {
    return false
  }
  try {
    if (!["http:", "https:"].includes(new URL(value.url).protocol)) return false
  } catch {
    return false
  }
  const rect = value.rect
  return [rect.x, rect.y, rect.width, rect.height].every(part => typeof part === "number" && Number.isFinite(part) && Math.abs(part) <= 100000)
    && Number(rect.width) > 0 && Number(rect.height) > 0
}
