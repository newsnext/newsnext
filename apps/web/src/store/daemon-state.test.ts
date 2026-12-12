/** @jest-environment happy-dom */
import type { ApplicationState } from "@newsnext/application/transport"
import { createDefaultPersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { flush, snapshot } from "solid-js"
import { expect, it, vi } from "bun:test"
import { syncAppIcon } from "@/lib/appearance/app-icon"
import { handleThemeModeSwitch } from "@/lib/appearance/theme"
import { connectDaemonEvents, daemonCall, daemonEvents, disconnectDaemonEvents } from "@/lib/daemon"
import { createApplicationDataFixture } from "@/test/application-data"
import { applicationState, daemonState, initializeDaemonState } from "./daemon-state"

vi.mock("@/lib/daemon", () => ({ daemonCall: vi.fn(), daemonEvents: new EventTarget(), connectDaemonEvents: vi.fn(), disconnectDaemonEvents: vi.fn() }))
vi.mock("@/lib/appearance/theme", () => ({ handleThemeModeSwitch: vi.fn(), THEME_MODE_KEY: "theme" }))
vi.mock("@/lib/appearance/app-icon", () => ({ syncAppIcon: vi.fn() }))
it("retries failed startup and applies shared appearance from revisioned events without a mounted owner", async () => {
  vi.useFakeTimers()
  const local = new Map<string, string>()
  vi.stubGlobal("localStorage", { getItem: (key: string) => local.get(key) ?? null, setItem: (key: string, value: string) => local.set(key, value) })
  try {
    const state: ApplicationState = { revision: 0, data: createApplicationDataFixture(), settings: createDefaultPersistedSettings() }
    expect(applicationState().revision).toBe(-1)
    vi.mocked(daemonCall).mockRejectedValueOnce(new Error("State unavailable"))
    const failed = expect(initializeDaemonState()).rejects.toThrow("State unavailable")
    await vi.advanceTimersByTimeAsync(120)
    await failed
    expect(disconnectDaemonEvents).toHaveBeenCalledOnce()
    daemonEvents.dispatchEvent(new CustomEvent("state", { detail: state }))
    expect(daemonState.snapshot.revision).toBe(-1)
    vi.mocked(daemonCall).mockClear()
    vi.mocked(connectDaemonEvents).mockClear()
    const ready = Promise.all([initializeDaemonState(), initializeDaemonState()])
    await vi.advanceTimersByTimeAsync(90)
    daemonEvents.dispatchEvent(new CustomEvent("state", { detail: state }))
    await ready
    await vi.advanceTimersByTimeAsync(30)
    expect(connectDaemonEvents).toHaveBeenCalledOnce()
    expect(daemonCall).not.toHaveBeenCalled()
    flush()
    expect(snapshot(applicationState())).toEqual(daemonState.snapshot)
    const data = daemonState.snapshot.data
    const next = { revision: 1, settings: structuredClone(state.settings) }
    next.settings.appearance.themeMode = "dark"
    next.settings.appearance.appIconColor = "purple"
    daemonEvents.dispatchEvent(new CustomEvent("settings.changed", { detail: next }))
    flush()
    expect(applicationState().settings.appearance.themeMode).toBe("dark")
    expect(state.settings.appearance.themeMode).toBe("system")
    expect(local.get("theme")).toBe("dark")
    next.settings.appearance.themeMode = "light"
    expect(applicationState().settings.appearance.themeMode).toBe("dark")
    daemonEvents.dispatchEvent(new CustomEvent("state", { detail: state }))
    flush()
    expect(applicationState().revision).toBe(1)
    expect(daemonState.snapshot.data).toBe(data)
    expect(handleThemeModeSwitch).toHaveBeenLastCalledWith("dark")
    expect(syncAppIcon).toHaveBeenLastCalledWith("purple")

    const missed = { revision: 3, data: createApplicationDataFixture({ boardId: "other" }), settings: next.settings }
    vi.mocked(daemonCall).mockResolvedValueOnce(missed)
    daemonEvents.dispatchEvent(new CustomEvent("settings.changed", { detail: { revision: 3, settings: missed.settings } }))
    expect(daemonState.snapshot.revision).toBe(1)
    await daemonState.refresh()
    flush()
    expect(snapshot(applicationState())).toEqual(missed)
    expect(daemonCall).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})
