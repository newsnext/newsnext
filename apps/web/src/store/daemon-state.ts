import type { ApplicationSettingsUpdate, ApplicationState } from "@newsnext/application/transport"
import { createStore, reconcile } from "solid-js"
import { syncAppIcon } from "@/lib/appearance/app-icon"
import { handleThemeModeSwitch, THEME_MODE_KEY } from "@/lib/appearance/theme"
import { ApplicationStateStore } from "@/lib/application-state"
import { connectDaemonEvents, daemonCall, daemonEvents } from "@/lib/daemon"

export const daemonState = new ApplicationStateStore({
  read: () => daemonCall<ApplicationState>("app.state"),
})
const [state, setState] = createStore({ application: structuredClone(daemonState.snapshot) })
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
  syncAppIcon(state.settings.appearance.appIconColor, state.revision)
})
let initialized = false
let initialization: Promise<void> | undefined
export function initializeDaemonState(): Promise<void> {
  if (!initialized) {
    initialized = true
    daemonEvents.addEventListener("state", event => daemonState.receive((event as CustomEvent<ApplicationState>).detail))
    daemonEvents.addEventListener("settings.changed", (event) => {
      if (!daemonState.receiveSettings((event as CustomEvent<ApplicationSettingsUpdate>).detail))
        void daemonState.refreshAfterReconnect().catch(console.error)
    })
    daemonEvents.addEventListener("reconnected", () => {
      void daemonState.refreshAfterReconnect().catch(console.error)
    })
    connectDaemonEvents()
  }
  initialization ??= daemonState.refresh().catch((error) => {
    initialization = undefined
    throw error
  })
  return initialization
}
