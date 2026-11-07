import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ desktop: false, openNative: vi.fn(), openWindow: vi.fn() }))
vi.mock("../desktop/index", () => ({ isDesktop: () => state.desktop, openDesktopSettings: state.openNative }))

const { openSettings } = await import("./navigation")

beforeEach(() => {
  vi.clearAllMocks()
  state.desktop = false
  state.openNative.mockResolvedValue(undefined)
  vi.stubGlobal("location", { origin: "http://localhost:3012" })
  vi.stubGlobal("window", { open: state.openWindow })
})
afterEach(() => vi.unstubAllGlobals())

describe("settings destinations", () => {
  it("opens the App connection panel without reloading the desktop page", async () => {
    state.desktop = true
    await openSettings("connections")
    expect(state.openNative).toHaveBeenCalledExactlyOnceWith("connections")
    expect(state.openWindow).not.toHaveBeenCalled()
  })

  it("opens Sources in the same desktop settings dialog", async () => {
    state.desktop = true
    await openSettings("sources")
    expect(state.openNative).toHaveBeenCalledExactlyOnceWith("sources")
    expect(state.openWindow).not.toHaveBeenCalled()
  })

  it("opens browser settings at the current app origin", async () => {
    await openSettings("data")
    expect(state.openWindow).toHaveBeenCalledExactlyOnceWith("http://localhost:3012/?settings=data", "_blank", "noopener")
    expect(state.openNative).not.toHaveBeenCalled()
  })

  it("reports a native opening failure without opening a second settings UI", async () => {
    state.desktop = true
    state.openNative.mockRejectedValueOnce(new Error("App unavailable"))
    await expect(openSettings()).rejects.toThrow("App unavailable")
    expect(state.openWindow).not.toHaveBeenCalled()
  })
})
