import { afterEach, beforeEach, expect, it, vi } from "bun:test"

const state = vi.hoisted(() => ({ assign: vi.fn(), scheme: "newsnext" }))
vi.mock("../daemon", () => ({ getDaemonDeepLinkScheme: () => state.scheme }))

const { openSettings } = await import("./navigation")

beforeEach(() => {
  vi.clearAllMocks()
  state.scheme = "newsnext"
  vi.stubGlobal("location", { assign: state.assign })
})
afterEach(() => vi.unstubAllGlobals())

it.each(["newsnext", "newsnext-dev"])("opens Web settings in the matching %s App", async (scheme) => {
  state.scheme = scheme
  await openSettings("connections")
  expect(state.assign).toHaveBeenCalledExactlyOnceWith(`${scheme}:///settings/connections`)
})
