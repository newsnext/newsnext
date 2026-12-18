import { afterEach, beforeEach, expect, it, vi } from "bun:test"

const state = vi.hoisted(() => ({ assign: vi.fn(), scheme: "newsnext" }))
vi.mock("../daemon", async importOriginal => ({ ...await importOriginal<typeof import("../daemon")>(), getDaemonDeepLinkScheme: () => state.scheme }))

const { openSettings } = await import("./navigation")

beforeEach(() => {
  vi.clearAllMocks()
  state.scheme = "newsnext"
  vi.stubGlobal("location", { assign: state.assign, origin: "http://[::1]:7332" })
})
afterEach(() => vi.unstubAllGlobals())

it.each(["newsnext", "newsnext-dev"])("opens Web settings in the matching %s App", async (scheme) => {
  state.scheme = scheme
  for (const tab of ["webAccess", "browser", "developer"] as const) {
    await openSettings(tab)
    expect(state.assign).toHaveBeenLastCalledWith(`${scheme}:///settings/${tab}`)
  }
})

it("blocks native deep links for a selected remote daemon", async () => {
  const { setDaemonBackend } = await import("../daemon")
  try {
    setDaemonBackend("http://192.168.0.20:7332")
    await openSettings()
    expect(state.assign).not.toHaveBeenCalled()
  } finally {
    setDaemonBackend("")
  }
})
