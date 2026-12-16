export const HEADER_NOTIFICATION_DURATION = 8000
export const HEADER_NOTIFICATION_HEIGHT = 80
export const HEADER_NOTIFICATION_WIDTH = 340
export interface HeaderNotification {
  action?: { label: string, run: () => void }
  description?: string
  title: string
  tone: "default" | "error" | "update" | "success"
}
