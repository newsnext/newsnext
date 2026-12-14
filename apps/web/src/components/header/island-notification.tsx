import type { JSX } from "@solidjs/web"
import type { HeaderNotification } from "./notification"
import { dynamic } from "@solidjs/web"
import { createMemo } from "solid-js"
import { PhInfo, PhWarningCircle } from "../icons/ph"

interface IslandNotificationProps {
  notification: HeaderNotification
}
export function IslandNotification(props: IslandNotificationProps): JSX.Element {
  const isError = createMemo(() => props.notification.tone === "error")
  const NotificationIcon = dynamic(() => isError() ? PhWarningCircle : PhInfo)
  return (
    <section role={isError() ? "alert" : "status"} class="grid size-full grid-cols-[auto_minmax(0,1fr)] items-center gap-3 px-4 text-left" onClick={event => event.stopPropagation()}>
      <NotificationIcon class={isError() ? "size-5 text-destructive" : "size-5 text-theme-400"} aria-hidden="true" />
      <div class="min-w-0">
        <h2 class="text-sm font-semibold">{props.notification.title}</h2>
        {props.notification.description && <p class="mt-1 line-clamp-2 text-xs leading-4 text-muted-foreground">{props.notification.description}</p>}
      </div>
    </section>
  )
}
