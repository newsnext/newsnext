import type { ApplicationState } from "@newsnext/application/transport"
import { createDefaultPersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { afterEach, expect, it, vi } from "bun:test"
import { createApplicationDataFixture } from "@/test/application-data"
import { ApplicationStateStore } from "./application-state"

function state(revision = 0): ApplicationState {
  return { revision, data: createApplicationDataFixture({ boardId: "board", createdAt: 1 }), settings: createDefaultPersistedSettings() }
}

afterEach(() => vi.useRealTimers())

it("lets a late stream state finish shared startup and cancels the pending HTTP fallback", async () => {
  vi.useFakeTimers()
  const response = Promise.withResolvers<ApplicationState>()
  const read = vi.fn((_signal: AbortSignal) => response.promise)
  const store = new ApplicationStateStore({ read })
  const first = store.refresh()
  const second = store.refresh()
  await vi.advanceTimersByTimeAsync(119)
  expect(read).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  const signal = read.mock.calls[0]![0]
  expect(signal.aborted).toBe(false)
  const next = state(2)
  next.settings.appearance.themeMode = "dark"
  store.receive(next)
  await Promise.all([first, second])
  expect(signal.aborted).toBe(true)
  response.reject(signal.reason)
  expect(read).toHaveBeenCalledOnce()
  expect(store.snapshot.revision).toBe(2)
  expect(store.snapshot.settings.appearance.themeMode).toBe("dark")
})

it.each(["success", "failure"])("releases the startup subscription after HTTP %s", async (outcome) => {
  vi.useFakeTimers()
  const response = Promise.withResolvers<ApplicationState>()
  const read = vi.fn((_signal: AbortSignal) => response.promise)
  const store = new ApplicationStateStore({ read })
  const startup = store.refresh()
  await vi.advanceTimersByTimeAsync(120)
  if (outcome === "success") {
    response.resolve(state(1))
    await startup
    expect(store.snapshot.revision).toBe(1)
  } else {
    response.reject(new Error("Unavailable"))
    await expect(startup).rejects.toThrow("Unavailable")
  }
  store.receive(state(2))
  expect(read.mock.calls[0]![0].aborted).toBe(false)
})

it.each([1, 3])("keeps the newer revision when a recovery read returns revision %i after a stream update", async (revision) => {
  const response = Promise.withResolvers<ApplicationState>()
  const read = vi.fn((_signal: AbortSignal) => response.promise)
  const store = new ApplicationStateStore({ read })
  store.receive(state(1))
  const recovery = store.refreshAfterPendingRead()
  expect(read).toHaveBeenCalledOnce()
  store.receive(state(2))
  response.resolve(state(revision))
  await recovery
  expect(read.mock.calls[0]![0].aborted).toBe(false)
  expect(store.snapshot.revision).toBe(Math.max(2, revision))
})

it("reads again when the pending read may predate a missed revision", async () => {
  const beforeGap = Promise.withResolvers<ApplicationState>()
  const read = vi.fn().mockReturnValueOnce(beforeGap.promise).mockResolvedValue(state(2))
  const store = new ApplicationStateStore({ read })
  store.receive(state(0))
  const initial = store.refresh()
  const recovered = store.refreshAfterPendingRead()
  beforeGap.resolve(state(1))
  await Promise.all([initial, recovered])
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
