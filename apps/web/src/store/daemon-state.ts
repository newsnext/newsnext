import type { ApplicationState } from "@newsnext/application/transport"
import { atom, getDefaultStore } from "jotai"
import { ApplicationStateStore } from "@/lib/application-state"
import { connectDaemonEvents, daemonCall, daemonEvents } from "@/lib/daemon"
import { handleThemeModeSwitch, THEME_MODE_KEY } from "@/lib/utils/swith-theme"

export const daemonState = new ApplicationStateStore({
  read: () => daemonCall<ApplicationState>("app.state"),
  patch: patch => daemonCall<ApplicationState>("app.patchSettings", { patch }),
})

const stateAtom = atom(daemonState.snapshot)
export const applicationStateAtom = atom(get => get(stateAtom))

// Both entrypoints use the default Jotai store. Subscribe before initialization
// so reads and optimistic edits see the same snapshot even before React mounts.
daemonState.subscribe(() => {
  const state = daemonState.snapshot
  getDefaultStore().set(stateAtom, state)
  const themeMode = state.settings.appearance.themeMode
  if (localStorage.getItem(THEME_MODE_KEY) !== themeMode) localStorage.setItem(THEME_MODE_KEY, themeMode)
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
