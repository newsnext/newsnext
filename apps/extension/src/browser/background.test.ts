import { expect, it, vi } from "bun:test"
import config from "../../wxt.config"

const mocks = vi.hoisted(() => {
  const event = { addListener: vi.fn() }
  const startup = { addListener: vi.fn() }
  const message = { addListener: vi.fn() }
  const port = { onMessage: message, onDisconnect: event, postMessage: vi.fn(), disconnect: vi.fn() }
  const browser = {
    runtime: { onInstalled: event, onStartup: startup, connectNative: () => port, getManifest: () => ({ version: "1" }) },
    contextMenus: { onClicked: event },
    action: { onClicked: event },
    tabs: { onActivated: event, onRemoved: event, onUpdated: event },
    alarms: { onAlarm: event, create: vi.fn() },
    storage: { local: { get: async () => ({ installationId: "test" }) } },
    declarativeNetRequest: { getSessionRules: async () => [], updateSessionRules: vi.fn() },
  }
  return { browser, port, startup, message }
})
vi.mock("@wxt-dev/browser", () => ({ browser: mocks.browser }))
const { default: background } = await import("../entrypoints/background")

it("requests the contextMenus namespace used before the native handshake on both engines", async () => {
  if (typeof config.manifest !== "function") throw new TypeError("Expected a manifest factory")
  for (const browser of ["firefox", "chrome"]) {
    const manifest = await config.manifest({ browser, command: "build", mode: "development", manifestVersion: 3 })
    expect(manifest.permissions).toContain("contextMenus")
    expect(manifest.permissions).toContain("nativeMessaging")
  }
})

it("retries a native timeout quietly and reports protocol errors once per handshake", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {})
  vi.useFakeTimers()
  try {
    background.main()
    const start = mocks.startup.addListener.mock.calls[0]![0]
    start()
    await vi.advanceTimersByTimeAsync(0)
    mocks.message.addListener.mock.calls[0]![0]({ type: "error", code: "TIMEOUT", message: "Server unavailable" })
    await vi.advanceTimersByTimeAsync(0)
    expect(errors).not.toHaveBeenCalled()
    expect(mocks.browser.alarms.create).toHaveBeenCalledWith("reconnect", { delayInMinutes: 0.5 })
    expect(mocks.port.postMessage).toHaveBeenCalledTimes(2)
    expect(mocks.port.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({
      browser: expect.objectContaining({ installationId: "test" }),
    }))
    mocks.message.addListener.mock.calls[1]![0]({ type: "error", code: "PROTOCOL_INCOMPATIBLE", message: "Reload" })
    await vi.advanceTimersByTimeAsync(0)
    expect(errors).toHaveBeenCalledTimes(1)
    expect(errors.mock.calls[0]![0].message).toBe("Reload")
  } finally {
    vi.useRealTimers()
    errors.mockRestore()
  }
})
