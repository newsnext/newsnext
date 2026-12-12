import type { ApplicationState } from "@newsnext/application/transport"
import { createSignal, createStore, reconcile } from "solid-js"
import { syncAppIcon } from "@/lib/appearance/app-icon"
import { handleThemeModeSwitch, THEME_MODE_KEY } from "@/lib/appearance/theme"
import { ApplicationStateStore } from "@/lib/application-state"
import { connectDaemonEvents, daemonCall } from "@/lib/daemon"
import { subscribeDaemonEvent } from "@/lib/daemon-events"

export const daemonState = new ApplicationStateStore({
  read: () => daemonCall<ApplicationState>("app.state", {}, AbortSignal.timeout(30_000)),
})
const [state, setState] = createStore({ application: structuredClone(daemonState.snapshot) })
const [daemonDisconnected, setDaemonDisconnected] = createSignal(false)
export { daemonDisconnected }
export const applicationState = () => state.application
let applied = daemonState.snapshot
daemonState.subscribe(() => {
  const state = daemonState.snapshot
  const previous = applied
  applied = state
  setState((draft) => {
    draft.application.revision = state.revision
    if (state.data !== previous.data)
      reconcile(structuredClone(state.data))(draft.application.data)
    if (state.settings !== previous.settings)
      reconcile(structuredClone(state.settings))(draft.application.settings)
  })
  if (state.settings === previous.settings && previous.revision >= 0)
    return
  const themeMode = state.settings.appearance.themeMode
  if (localStorage.getItem(THEME_MODE_KEY) !== themeMode)
    localStorage.setItem(THEME_MODE_KEY, themeMode)
  handleThemeModeSwitch(themeMode)
  syncAppIcon(state.settings.appearance.appIconColor)
})
let initialization: Promise<void> | undefined
export function initializeDaemonState(): Promise<void> {
  initialization ??= daemonState.refresh().then(() => {
    // A new event stream starts with the current snapshot, covering writes during startup.
    subscribeDaemonEvent("state", state => daemonState.receive(state))
    subscribeDaemonEvent("settings.changed", (update) => {
      if (!daemonState.receiveSettings(update))
        void daemonState.refreshAfterPendingRead().catch(console.error)
    })
    subscribeDaemonEvent("disconnected", () => setDaemonDisconnected(true))
    subscribeDaemonEvent("reconnected", () => setDaemonDisconnected(false))
    connectDaemonEvents()
  }).catch((error) => {
    initialization = undefined
    throw error
  })
  return initialization
}
