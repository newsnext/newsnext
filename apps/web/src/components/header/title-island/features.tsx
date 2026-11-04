import type { Accessor } from "solid-js"
import type { HeaderNotification } from "../notification"
import type { TitleIslandFeature } from "./feature"
import { createEffect, createMemo, createSignal } from "solid-js"
import { IslandNotification } from "../island-notification"
import { HEADER_NOTIFICATION_DURATION, HEADER_NOTIFICATION_HEIGHT, HEADER_NOTIFICATION_WIDTH } from "../notification"
import { TITLE_ISLAND_FEATURE_PRIORITY } from "./feature"
import { ThemeFeature } from "./theme"

export function useThemeFeature(): {
  feature: TitleIslandFeature | null
  open: () => void
} {
  const [isOpen, setIsOpen] = createSignal(false)
  return {
    get feature() {
      return isOpen()
        ? {
            blockOutsideInteraction: true,
            content: <ThemeFeature />,
            height: 110,
            id: "board-theme",
            onDismiss: () => setIsOpen(false),
            priority: TITLE_ISLAND_FEATURE_PRIORITY.panel,
            width: 270,
          }
        : null
    },
    open: () => setIsOpen(true),
  }
}
export function useNotificationFeature(notification: Accessor<HeaderNotification | null>, onDismiss: () => void): Accessor<TitleIslandFeature | null> {
  const [lastNotification] = createSignal<HeaderNotification | null>(previous => notification() ?? previous ?? null)
  createEffect(() => notification(), (value) => {
    if (!value)
      return
    const timer = window.setTimeout(onDismiss, HEADER_NOTIFICATION_DURATION)
    return () => window.clearTimeout(timer)
  })
  return createMemo(() => notification() ? { content: <IslandNotification notification={lastNotification()!} />, height: notification()?.description ? HEADER_NOTIFICATION_HEIGHT : 64, id: "notification", onDismiss, priority: TITLE_ISLAND_FEATURE_PRIORITY.notification, width: HEADER_NOTIFICATION_WIDTH } : null)
}
