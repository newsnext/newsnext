import type { AllEventName, EventPayload } from "@newsnext/internal-contracts/events"
import { useEffect, useEffectEvent } from "react"
import { daemonEvents } from "@/lib/daemon"

export function useDaemonEvent<Name extends AllEventName>(name: Name, handler: (payload: EventPayload<Name>) => void, enabled = true): void {
  const onEvent = useEffectEvent(handler)
  useEffect(() => {
    if (!enabled) return
    const listener = (event: Event): void => onEvent((event as CustomEvent<EventPayload<Name>>).detail)
    daemonEvents.addEventListener(name, listener)
    return () => daemonEvents.removeEventListener(name, listener)
  }, [enabled, name])
}
