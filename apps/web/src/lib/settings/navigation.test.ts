import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ desktop: false, popup: false, openNative: vi.fn(), openTab: vi.fn() }))
vi.mock("../desktop", () => ({ isDesktop: () => state.desktop, openDesktopSettings: state.openNative }))
vi.mock("../app-tab", () => ({ openAppTab: state.openTab }))
vi.mock("../popup", () => ({ isExtensionPopup: () => state.popup }))

const { openSettings } = await import("./navigation")
const storage = { setItem: vi.fn(), getItem: vi.fn(), removeItem: vi.fn() }

beforeEach(() => {
  vi.clearAllMocks()
  state.desktop = false
  state.popup = false
  state.openNative.mockResolvedValue(undefined)
  state.openTab.mockResolvedValue(undefined)
  vi.stubGlobal("localStorage", storage)
  vi.stubGlobal("window", new EventTarget())
})
afterEach(() => vi.unstubAllGlobals())

describe("settings destinations", () => {
  it("opens the App connection panel without reloading the desktop page", async () => {
    state.desktop = true
    await openSettings("connections")
    expect(state.openNative).toHaveBeenCalledExactlyOnceWith("connections")
    expect(state.openTab).not.toHaveBeenCalled()
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it("opens Sources in the same desktop settings dialog", async () => {
    state.desktop = true
    await openSettings("sources")
    expect(state.openNative).toHaveBeenCalledExactlyOnceWith("sources")
    expect(state.openTab).not.toHaveBeenCalled()
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it("retains browser settings intents", async () => {
    await openSettings("data")
    expect(storage.setItem).toHaveBeenCalledExactlyOnceWith("newsnext-open-settings", "data")
    expect(state.openTab).toHaveBeenCalledExactlyOnceWith("data")
    expect(state.openNative).not.toHaveBeenCalled()
  })

  it("leaves popup opening to its issuing browser", async () => {
    state.popup = true
    await openSettings()
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(state.openTab).toHaveBeenCalledExactlyOnceWith("general")
    expect(state.openNative).not.toHaveBeenCalled()
  })

  it("reports a native opening failure without opening a second settings UI", async () => {
    state.desktop = true
    state.openNative.mockRejectedValueOnce(new Error("App unavailable"))
    await expect(openSettings()).rejects.toThrow("App unavailable")
    expect(state.openTab).not.toHaveBeenCalled()
  })
})
