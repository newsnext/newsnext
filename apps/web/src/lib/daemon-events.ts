import type { ApplicationSettingsUpdate, ApplicationState } from "@newsnext/application/transport"
import type { AllEventName, EventPayload } from "@newsnext/internal-contracts/events"
import { daemonEvents } from "./daemon"

export type DaemonEventName = AllEventName | "reconnected" | "disconnected"
// Settings are owned by the application; wire contracts validate their envelope.
export type DaemonEventPayload<Name extends DaemonEventName>
  = Name extends "state" ? Omit<EventPayload<"state">, "settings"> & Pick<ApplicationState, "settings">
    : Name extends "settings.changed" ? Omit<EventPayload<"settings.changed">, "settings"> & Pick<ApplicationSettingsUpdate, "settings">
    : Name extends "reconnected" ? { initial: boolean }
    : Name extends AllEventName ? EventPayload<Name> : undefined

/** Native EventTarget subscriptions share one typed payload adapter and cleanup path. */
export function subscribeDaemonEvent<Name extends DaemonEventName>(name: Name, handler: (payload: DaemonEventPayload<Name>) => void): () => void {
  const listener = (event: Event): void => handler((event as CustomEvent<DaemonEventPayload<Name>>).detail)
  daemonEvents.addEventListener(name, listener)
  return () => daemonEvents.removeEventListener(name, listener)
}
