import { beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ desktop: false, openNative: vi.fn(), openApp: vi.fn() }))
vi.mock("../desktop", () => ({ isDesktop: () => state.desktop, openDesktopSettings: state.openNative }))
vi.mock("../open-app", () => ({ openApp: state.openApp }))

const { openSettings } = await import("./navigation")

beforeEach(() => {
  vi.clearAllMocks()
  state.desktop = false
  state.openNative.mockResolvedValue(undefined)
  state.openApp.mockResolvedValue(undefined)
})

describe("settings destinations", () => {
  it("opens the App connection panel without reloading the desktop page", async () => {
    state.desktop = true
    await openSettings("connections")
    expect(state.openNative).toHaveBeenCalledExactlyOnceWith("connections")
    expect(state.openApp).not.toHaveBeenCalled()
  })

  it("opens Sources in the same desktop settings dialog", async () => {
    state.desktop = true
    await openSettings("sources")
    expect(state.openNative).toHaveBeenCalledExactlyOnceWith("sources")
    expect(state.openApp).not.toHaveBeenCalled()
  })

  it("passes browser settings to the App opener", async () => {
    await openSettings("data")
    expect(state.openApp).toHaveBeenCalledExactlyOnceWith("/?settings=data")
    expect(state.openNative).not.toHaveBeenCalled()
  })

  it("reports a native opening failure without opening a second settings UI", async () => {
    state.desktop = true
    state.openNative.mockRejectedValueOnce(new Error("App unavailable"))
    await expect(openSettings()).rejects.toThrow("App unavailable")
    expect(state.openApp).not.toHaveBeenCalled()
  })
})
