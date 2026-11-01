import type { ApplicationState } from "@newsnext/application/transport"
import { createStore, reconcile } from "solid-js"
import { ApplicationStateStore } from "@/lib/application-state"
import { connectDaemonEvents, daemonCall, daemonEvents } from "@/lib/daemon"
import { handleThemeModeSwitch, THEME_MODE_KEY } from "@/lib/utils/swith-theme"

export const daemonState = new ApplicationStateStore({
  read: () => daemonCall<ApplicationState>("app.state"),
  patch: patch => daemonCall<ApplicationState>("app.patchSettings", { patch }),
})
const [state, setState] = createStore({ application: structuredClone(daemonState.snapshot) })
export const applicationState = () => state.application
daemonState.subscribe(() => {
  const state = daemonState.snapshot
  setState((draft) => {
    reconcile(structuredClone(state))(draft.application)
  })
  const themeMode = state.settings.appearance.themeMode
  if (localStorage.getItem(THEME_MODE_KEY) !== themeMode)
    localStorage.setItem(THEME_MODE_KEY, themeMode)
  handleThemeModeSwitch(themeMode)
})
let initialized = false
let initialization: Promise<void> | undefined
export function initializeDaemonState(): Promise<void> {
  if (!initialized) {
    initialized = true
    daemonEvents.addEventListener("state", event => daemonState.receive((event as CustomEvent<ApplicationState>).detail))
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
