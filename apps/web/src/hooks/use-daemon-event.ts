import type { Accessor } from "solid-js"
import type { DaemonEventName, DaemonEventPayload } from "@/lib/daemon-events"
import { createEffect } from "solid-js"
import { subscribeDaemonEvent } from "@/lib/daemon-events"

export function useDaemonEvent<Name extends DaemonEventName>(name: Name, handler: (payload: DaemonEventPayload<Name>) => void, enabled: Accessor<boolean> = () => true): void {
  createEffect(() => [enabled(), name] as const, ([currentEnabled, currentName]) => {
    if (!currentEnabled)
      return
    return subscribeDaemonEvent(currentName, handler)
  })
}
