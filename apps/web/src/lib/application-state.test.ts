import type { ApplicationState } from "@newsnext/application/transport"
import { createInitialApplicationData } from "@newsnext/application/application/index"
import { createDefaultPersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { expect, it, vi } from "vitest"
import { ApplicationStateStore } from "./application-state"

function state(revision = 0): ApplicationState {
  return { revision, data: createInitialApplicationData({ boardId: "board", createdAt: 1 }), settings: createDefaultPersistedSettings() }
}

it("shares initial and reconnect reads and rejects a response older than an SSE update", async () => {
  const response = Promise.withResolvers<ApplicationState>()
  const read = vi.fn(() => response.promise)
  const store = new ApplicationStateStore({ read })
  const first = store.refresh()
  const second = store.refresh()
  const next = state(2)
  next.settings.appearance.themeMode = "dark"
  store.receive(next)
  response.resolve(state(1))
  await Promise.all([first, second])
  expect(read).toHaveBeenCalledOnce()
  expect(store.snapshot.revision).toBe(2)
  expect(store.snapshot.settings.appearance.themeMode).toBe("dark")
})

it("reads again after reconnect if the pending read began before the SSE connection", async () => {
  const beforeConnection = Promise.withResolvers<ApplicationState>()
  const read = vi.fn().mockReturnValueOnce(beforeConnection.promise).mockResolvedValue(state(2))
  const store = new ApplicationStateStore({ read })
  const initial = store.refresh()
  const reconnected = store.refreshAfterReconnect()
  beforeConnection.resolve(state(1))
  await Promise.all([initial, reconnected])
  expect(read).toHaveBeenCalledTimes(2)
  expect(store.snapshot.revision).toBe(2)
})

it("keeps equal snapshots stable and notifies subscribers only for changed state", () => {
  const store = new ApplicationStateStore({ read: async () => state() })
  const changed = vi.fn()
  const off = store.subscribe(changed)
  store.receive(state(1))
  const current = store.snapshot
  store.receive(structuredClone(current))
  expect(store.snapshot).toBe(current)
  expect(changed).toHaveBeenCalledOnce()
  off()
  store.receive(state(2))
  expect(changed).toHaveBeenCalledOnce()
})

it("applies contiguous settings updates without replacing Board data", () => {
  const store = new ApplicationStateStore({ read: async () => state() })
  const settings = state().settings
  settings.appearance.themeMode = "dark"
  expect(store.receiveSettings({ revision: 0, settings })).toBe(false)
  store.receive(state(2))
  const data = store.snapshot.data
  expect(store.receiveSettings({ revision: 3, settings })).toBe(true)
  expect(store.snapshot.data).toBe(data)
  expect(store.snapshot.settings.appearance.themeMode).toBe("dark")
  expect(store.receiveSettings({ revision: 2, settings: state().settings })).toBe(true)
  expect(store.receiveSettings({ revision: 5, settings: state().settings })).toBe(false)
  expect(store.snapshot.revision).toBe(3)
  expect(store.snapshot.settings.appearance.themeMode).toBe("dark")
})
