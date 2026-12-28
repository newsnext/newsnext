import type { JSX } from "@solidjs/web"
import type { HeaderNotification } from "./notification"
import { Button } from "@newsnext/ui/components/button"
import { PhArrowCircleLeft, PhCheckCircle, PhInfo, PhWarningCircle } from "@newsnext/ui/components/icons"
import { dynamic } from "@solidjs/web"

const icons = { default: PhInfo, update: PhArrowCircleLeft, success: PhCheckCircle, error: PhWarningCircle }
const colors = { default: "text-theme-400", update: "rotate-90 text-theme-500", success: "text-green-500", error: "text-destructive" }

interface IslandNotificationProps {
  notification: HeaderNotification
}
export function IslandNotification(props: IslandNotificationProps): JSX.Element {
  const NotificationIcon = dynamic(() => icons[props.notification.tone])
  return (
    <section role={props.notification.tone === "error" ? "alert" : "status"} class="grid size-full grid-flow-col grid-cols-[auto_minmax(0,1fr)] items-center gap-3 px-4 text-left" onClick={event => event.stopPropagation()}>
      <NotificationIcon class={`size-5 ${colors[props.notification.tone]}`} aria-hidden="true" />
      <div class="min-w-0">
        <h2 class="text-sm font-semibold">{props.notification.title}</h2>
        {props.notification.description && <p class="mt-1 line-clamp-2 text-xs leading-4 text-muted-foreground">{props.notification.description}</p>}
      </div>
      {props.notification.action && (
        <Button size="sm" onClick={() => props.notification.action?.run()}>{props.notification.action.label}</Button>
      )}
    </section>
  )
}
