import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test"

const state = vi.hoisted(() => ({ desktop: false, openNative: vi.fn(), openWindow: vi.fn(), assign: vi.fn(), scheme: "newsnext" }))
vi.mock("../desktop/index", () => ({ isDesktop: () => state.desktop, openDesktopSettings: state.openNative }))

vi.mock("../daemon", () => ({ getDaemonDeepLinkScheme: () => state.scheme }))

const { openSettings } = await import("./navigation")

beforeEach(() => {
  vi.clearAllMocks()
  state.desktop = false
  state.scheme = "newsnext"
  state.openNative.mockResolvedValue(undefined)
  vi.stubGlobal("location", { assign: state.assign })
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

  it("opens Sources in the desktop settings window", async () => {
    state.desktop = true
    await openSettings("sources")
    expect(state.openNative).toHaveBeenCalledExactlyOnceWith("sources")
    expect(state.openWindow).not.toHaveBeenCalled()
  })

  it.each(["newsnext", "newsnext-dev"])("opens Web settings in the matching %s App", async (scheme) => {
    state.scheme = scheme
    await openSettings("connections")
    expect(state.assign).toHaveBeenCalledExactlyOnceWith(`${scheme}:///settings/connections`)
    expect(state.openNative).not.toHaveBeenCalled()
    expect(state.openWindow).not.toHaveBeenCalled()
  })

  it("reports a native opening failure without opening a second settings UI", async () => {
    state.desktop = true
    state.openNative.mockRejectedValueOnce(new Error("App unavailable"))
    await expect(openSettings()).rejects.toThrow("App unavailable")
    expect(state.openWindow).not.toHaveBeenCalled()
  })
})
