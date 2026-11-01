import type { AllEventName, EventPayload } from "@newsnext/internal-contracts/events"
import type { Accessor } from "solid-js"
import { createEffect } from "solid-js"
import { daemonEvents } from "@/lib/daemon"

export function useDaemonEvent<Name extends AllEventName>(name: Name, handler: (payload: EventPayload<Name>) => void, enabled: Accessor<boolean> = () => true): void {
  createEffect(() => [enabled(), name] as const, ([currentEnabled, currentName]) => {
    if (!currentEnabled)
      return
    const listener = (event: Event): void => handler((event as CustomEvent<EventPayload<Name>>).detail)
    daemonEvents.addEventListener(currentName, listener)
    return () => daemonEvents.removeEventListener(currentName, listener)
  })
}
