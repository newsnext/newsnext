import type { Accessor } from "solid-js"
import type { HeaderNotification } from "../notification"
import type { TitleIslandFeature } from "./feature"
import { createEffect, createMemo, createSignal } from "solid-js"
import { IslandNotification } from "../island-notification"
import { HEADER_NOTIFICATION_DURATION, HEADER_NOTIFICATION_HEIGHT, HEADER_NOTIFICATION_WIDTH } from "../notification"
import { TITLE_ISLAND_FEATURE_PRIORITY } from "./feature"

export function useNotificationFeature(notification: Accessor<HeaderNotification | null>, onDismiss: () => void): Accessor<TitleIslandFeature | null> {
  const [lastNotification] = createSignal<HeaderNotification | null>(previous => notification() ?? previous ?? null)
  createEffect(() => notification(), (value) => {
    if (!value)
      return
    const timer = window.setTimeout(onDismiss, HEADER_NOTIFICATION_DURATION)
    return () => window.clearTimeout(timer)
  })
  return createMemo(() => notification() ? { content: <IslandNotification notification={lastNotification()!} />, height: notification()?.description ? HEADER_NOTIFICATION_HEIGHT : 64, onDismiss, priority: TITLE_ISLAND_FEATURE_PRIORITY.notification, width: HEADER_NOTIFICATION_WIDTH } : null)
}
