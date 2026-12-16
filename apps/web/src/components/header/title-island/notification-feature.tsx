import type { Accessor } from "solid-js"
import type { HeaderNotification } from "../notification"
import type { TitleIslandFeature } from "./feature"
import { createEffect, createMemo } from "solid-js"
import { IslandNotification } from "../island-notification"
import { HEADER_NOTIFICATION_DURATION, HEADER_NOTIFICATION_HEIGHT, HEADER_NOTIFICATION_WIDTH } from "../notification"
import { TITLE_ISLAND_FEATURE_PRIORITY } from "./feature"

function successWidth(title: string) {
  const context = document.createElement("canvas").getContext("2d")
  if (!context) return 256
  context.font = `600 14px ${getComputedStyle(document.body).fontFamily || "system-ui"}`
  return Math.min(HEADER_NOTIFICATION_WIDTH, Math.ceil(context.measureText(title).width) + 72)
}

export function useNotificationFeature(notification: Accessor<HeaderNotification | null>, onDismiss: () => void): Accessor<TitleIslandFeature | null> {
  createEffect(() => notification(), (value) => {
    if (!value)
      return
    const timer = window.setTimeout(onDismiss, value.tone === "success" ? 3000 : HEADER_NOTIFICATION_DURATION)
    return () => window.clearTimeout(timer)
  })
  return createMemo(() => {
    const value = notification()
    if (!value) return null
    return {
      content: <IslandNotification notification={value} />,
      height: value.description ? HEADER_NOTIFICATION_HEIGHT : 64,
      onDismiss,
      priority: TITLE_ISLAND_FEATURE_PRIORITY.notification,
      width: value.tone === "success" ? successWidth(value.title) : HEADER_NOTIFICATION_WIDTH,
    }
  })
}
