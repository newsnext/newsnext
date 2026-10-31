import type { DesktopSettings } from "./mygo.gen"
import { QueryClient } from "@tanstack/react-query"
import { afterEach, expect, it, vi } from "vitest"

const native = vi.hoisted(() => ({ read: vi.fn(), subscribe: vi.fn() }))
vi.mock("./mygo.gen", () => ({ Desktop: { getSettings: native.read }, events: { desktopSettingsChanged: { on: native.subscribe } } }))
const { desktopSettingsQuery, subscribeToDesktopSettings } = await import("./desktop-settings")

function snapshot(revision: number, iconColor: string): DesktopSettings {
  return { revision, iconColor, tab: "general", openRequested: false, icons: [], installing: false, installPath: "", installError: "", updatesAvailable: true, automaticUpdates: false, version: "1.0.0" }
}

afterEach(() => vi.clearAllMocks())

it("keeps a native event newer than an in-flight read and rejects delayed events", async () => {
  const client = new QueryClient()
  let receive!: (value: DesktopSettings) => void
  const off = vi.fn()
  native.subscribe.mockImplementation((listener) => {
    receive = listener
    return off
  })
  let resolve!: (value: DesktopSettings) => void
  native.read.mockImplementation(() => new Promise<DesktopSettings>((done) => {
    resolve = done
  }))
  const unsubscribe = subscribeToDesktopSettings(client)
  try {
    const query = desktopSettingsQuery(client)
    const pending = client.fetchQuery(query)
    receive(snapshot(2, "blue"))
    resolve(snapshot(1, "red"))
    expect(await pending).toMatchObject({ revision: 2, iconColor: "blue" })
    receive(snapshot(0, "green"))
    expect(client.getQueryData(query.queryKey)).toMatchObject({ revision: 2, iconColor: "blue" })
  } finally {
    unsubscribe()
    client.clear()
  }
  expect(off).toHaveBeenCalledOnce()
})

it("shares the cached native snapshot across settings sections", async () => {
  const client = new QueryClient()
  native.read.mockResolvedValue(snapshot(3, "cyan"))
  try {
    await client.fetchQuery(desktopSettingsQuery(client))
    expect(await client.fetchQuery(desktopSettingsQuery(client))).toMatchObject({ revision: 3, iconColor: "cyan" })
    expect(native.read).toHaveBeenCalledOnce()
  } finally {
    client.clear()
  }
})
