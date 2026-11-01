import type { ApplicationState } from "@newsnext/application/transport"
import { createInitialApplicationData } from "@newsnext/application/application/index"
import { createDefaultPersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { flush, snapshot } from "solid-js"
import { expect, it, vi } from "vitest"
import { daemonCall } from "@/lib/daemon"
import { handleThemeModeSwitch } from "@/lib/utils/swith-theme"
import { applicationState, daemonState, initializeDaemonState } from "./daemon-state"

vi.mock("@/lib/daemon", () => ({ daemonCall: vi.fn(), daemonEvents: new EventTarget(), connectDaemonEvents: vi.fn() }))
vi.mock("@/lib/utils/swith-theme", () => ({ handleThemeModeSwitch: vi.fn(), THEME_MODE_KEY: "theme" }))
it("updates unmounted store reads through initialization, optimistic settings and rollback", async () => {
  const local = new Map<string, string>()
  vi.stubGlobal("localStorage", { getItem: (key: string) => local.get(key) ?? null, setItem: (key: string, value: string) => local.set(key, value) })
  try {
    const state: ApplicationState = { revision: 0, data: createInitialApplicationData(), settings: createDefaultPersistedSettings() }
    expect(applicationState().revision).toBe(-1)
    vi.mocked(daemonCall).mockResolvedValueOnce(state)
    await Promise.all([initializeDaemonState(), initializeDaemonState()])
    expect(daemonCall).toHaveBeenCalledOnce()
    flush()
    expect(snapshot(applicationState())).toEqual(daemonState.snapshot)
    const failure = Promise.withResolvers<ApplicationState>()
    vi.mocked(daemonCall).mockReturnValueOnce(failure.promise)
    const patch = daemonState.patchSettings({ appearance: { themeMode: "dark" } })
    flush()
    expect(applicationState().settings.appearance.themeMode).toBe("dark")
    expect(state.settings.appearance.themeMode).toBe("system")
    expect(local.get("theme")).toBe("dark")
    failure.reject(new Error("Save failed"))
    await expect(patch).rejects.toThrow("Save failed")
    flush()
    expect(applicationState().settings.appearance.themeMode).toBe("system")
    expect(handleThemeModeSwitch).toHaveBeenLastCalledWith("system")
  } finally {
    vi.unstubAllGlobals()
  }
})
