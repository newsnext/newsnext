/** @jest-environment happy-dom */
import type { ApplicationState } from "@newsnext/application/transport"
import { createDefaultPersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { afterEach, beforeEach, expect, it, vi } from "bun:test"
import { createApplicationDataFixture } from "@/test/application-data"
import { ApplicationStateStore } from "../application-state"

const native = vi.hoisted(() => ({ desktop: false, icon: vi.fn(), appearance: vi.fn() }))
vi.mock("../desktop/index", () => ({ isDesktop: () => native.desktop, setDesktopIconColor: native.icon, setDesktopAppearance: native.appearance }))

let syncAppIcon: typeof import("./app-icon").syncAppIcon
let link: HTMLLinkElement
let fallback: HTMLLinkElement

beforeEach(async () => {
  vi.resetModules()
  native.desktop = false
  native.icon.mockResolvedValue(undefined)
  native.appearance.mockResolvedValue(undefined)
  syncAppIcon = (await import("./app-icon")).syncAppIcon
  fallback = document.createElement("link")
  fallback.rel = "icon"
  fallback.type = "image/png"
  fallback.setAttribute("sizes", "96x96")
  fallback.href = "/icon/red.png"
  document.head.append(fallback)
  link = document.createElement("link")
  link.rel = "icon"
  link.type = "image/svg+xml"
  link.href = "/icon/red.svg"
  document.head.append(link)
})

afterEach(() => {
  link.remove()
  fallback.remove()
  document.documentElement.classList.remove("blue", "green")
  localStorage.clear()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

it("uses the shared App icon in browsers while Board themes leave it unchanged", async () => {
  const { handleThemeSwitch } = await import("./theme")
  syncAppIcon("purple", 2)
  expect(link.getAttribute("href")).toBe("/icon/purple.svg")
  expect(link.type).toBe("image/svg+xml")
  handleThemeSwitch("green")
  expect(link.getAttribute("href")).toBe("/icon/purple.svg")
  syncAppIcon("blue", 3)
  expect(link.getAttribute("href")).toBe("/icon/blue.svg")
  handleThemeSwitch("blue")
  expect(link.getAttribute("href")).toBe("/icon/blue.svg")
  expect(native.icon).not.toHaveBeenCalled()
  expect(fallback.getAttribute("href")).toBe("/icon/red.png")
  expect(fallback.type).toBe("image/png")
  expect(fallback.getAttribute("sizes")).toBe("96x96")
})

it("keeps the newest shared icon and refreshes it after reconnecting", async () => {
  const state: ApplicationState = { revision: 1, data: createApplicationDataFixture(), settings: createDefaultPersistedSettings() }
  const read = vi.fn().mockResolvedValue(state)
  const store = new ApplicationStateStore({ read })
  store.subscribe(() => syncAppIcon(store.snapshot.settings.appearance.appIconColor, store.snapshot.revision))
  await store.refresh()
  expect(link.getAttribute("href")).toBe("/icon/red.svg")
  const purple = structuredClone(state)
  purple.revision = 3
  purple.settings.appearance.appIconColor = "purple"
  store.receive(purple)
  store.receive(state)
  expect(link.getAttribute("href")).toBe("/icon/purple.svg")
  const next = structuredClone(purple)
  next.revision = 4
  next.settings.appearance.appIconColor = "teal"
  read.mockResolvedValueOnce(next)
  await store.refreshAfterPendingRead()
  expect(link.getAttribute("href")).toBe("/icon/teal.svg")
})

it("mirrors shared icon changes on native surfaces without repeating unchanged colors", () => {
  native.desktop = true
  syncAppIcon("purple", 3)
  syncAppIcon("purple", 4)
  syncAppIcon("blue", 5)
  expect(native.icon.mock.calls).toEqual([["purple", 3], ["blue", 5]])
  expect(link.getAttribute("href")).toBe("/icon/blue.svg")
})

it("allows a failed native update to retry on the next confirmed snapshot", async () => {
  native.desktop = true
  vi.spyOn(console, "error").mockImplementation(() => {})
  const error = new Error("Native icon unavailable")
  native.icon.mockRejectedValueOnce(error)
  syncAppIcon("purple", 3)
  await vi.waitFor(() => expect(console.error).toHaveBeenCalledWith(error))
  syncAppIcon("purple", 4)
  expect(native.icon.mock.calls).toEqual([["purple", 3], ["purple", 4]])
})
