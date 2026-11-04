import type { SettingsPatch } from "@newsnext/application/settings/settings-patch"
import type { ApplicationState } from "@newsnext/application/transport"
import { createInitialApplicationData } from "@newsnext/application/application/index"
import { createDefaultPersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { applySettingsPatch } from "@newsnext/application/settings/settings-patch"
import { expect, it, vi } from "vitest"
import { ApplicationStateStore } from "./application-state"

function state(revision = 0): ApplicationState {
  return { revision, data: createInitialApplicationData({ boardId: "board", createdAt: 1 }), settings: createDefaultPersistedSettings() }
}

it("shares initial and reconnect reads and rejects a response older than an SSE update", async () => {
  const response = Promise.withResolvers<ApplicationState>()
  const read = vi.fn(() => response.promise)
  const store = new ApplicationStateStore({ read, patch: async () => state() })
  const first = store.refresh()
  const second = store.refresh()
  store.receive({ ...state(2), settings: applySettingsPatch(state().settings, { appearance: { themeMode: "dark" } }) })
  response.resolve(state(1))
  await Promise.all([first, second])
  expect(read).toHaveBeenCalledOnce()
  expect(store.snapshot.revision).toBe(2)
  expect(store.snapshot.settings.appearance.themeMode).toBe("dark")
})

it("reads again after reconnect if the pending read began before the SSE connection", async () => {
  const beforeConnection = Promise.withResolvers<ApplicationState>()
  const read = vi.fn().mockReturnValueOnce(beforeConnection.promise).mockResolvedValue(state(2))
  const store = new ApplicationStateStore({ read, patch: async () => state() })
  const initial = store.refresh()
  const reconnected = store.refreshAfterReconnect()
  beforeConnection.resolve(state(1))
  await Promise.all([initial, reconnected])
  expect(read).toHaveBeenCalledTimes(2)
  expect(store.snapshot.revision).toBe(2)
})

it("rolls back a rejected edit while preserving later edits and authoritative updates", async () => {
  const failure = Promise.withResolvers<ApplicationState>()
  let authoritative = state()
  const patch = vi.fn(async (value: SettingsPatch) => {
    if (value.appearance?.themeMode) return failure.promise
    authoritative = { ...authoritative, revision: authoritative.revision + 1, settings: applySettingsPatch(authoritative.settings, value) }
    return authoritative
  })
  const store = new ApplicationStateStore({ read: async () => authoritative, patch })
  await store.refresh()
  const theme = store.patchSettings({ appearance: { themeMode: "dark", fontFamily: "Arial", fontSize: 18 } })
  const rejected = expect(theme).rejects.toThrow("Save failed")
  const shortcut = store.patchSettings({ shortcuts: { search: null } })
  expect(store.snapshot.settings.appearance.themeMode).toBe("dark")
  expect(store.snapshot.settings.shortcuts.search).toBeNull()
  authoritative = { ...state(3), settings: applySettingsPatch(state().settings, { appearance: { localePreference: "zh-CN", fontFamily: "PingFang SC", fontSize: 20 } }) }
  store.receive(authoritative)
  failure.reject(new Error("Save failed"))
  await rejected
  await shortcut
  expect(store.snapshot.settings.appearance).toEqual({ themeMode: "system", localePreference: "zh-CN", fontFamily: "PingFang SC", fontSize: 20 })
  expect(store.snapshot.settings.shortcuts.search).toBeNull()
  expect(patch).toHaveBeenCalledTimes(2)
})

it("keeps a newer SSE state when an earlier settings save finishes", async () => {
  const response = Promise.withResolvers<ApplicationState>()
  const store = new ApplicationStateStore({ read: async () => state(), patch: () => response.promise })
  await store.refresh()
  const saved = store.patchSettings({ appearance: { themeMode: "dark", fontFamily: "Arial", fontSize: 18 } })
  store.receive({ ...state(2), settings: applySettingsPatch(state().settings, { appearance: { themeMode: "light", fontFamily: "PingFang SC", fontSize: 20 } }) })
  response.resolve({ ...state(1), settings: applySettingsPatch(state().settings, { appearance: { themeMode: "dark", fontFamily: "Arial", fontSize: 18 } }) })
  await saved
  expect(store.snapshot.revision).toBe(2)
  expect(store.snapshot.settings.appearance.themeMode).toBe("light")
  expect(store.snapshot.settings.appearance.fontFamily).toBe("PingFang SC")
  expect(store.snapshot.settings.appearance.fontSize).toBe(20)
})
