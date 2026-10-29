import process from "node:process"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  signals: new Map<string, () => void>(),
  instance: vi.fn(),
  connect: vi.fn(),
  close: vi.fn(),
  quit: vi.fn(),
  message: vi.fn(),
  window: vi.fn(),
}))

vi.mock("node:fs", () => ({
  existsSync: vi.fn(() => false),
  mkdirSync: vi.fn(),
  readFileSync: vi.fn(() => "{}"),
  renameSync: vi.fn(),
  rmSync: vi.fn(),
  writeFileSync: vi.fn(),
}))
vi.mock("electrobun/main", () => ({
  default: { events: { on: vi.fn() } },
  ApplicationMenu: { setApplicationMenu: vi.fn() },
  BrowserView: { defineRPC: vi.fn() },
  BrowserWindow: mocks.window,
  BuildConfig: { getSync: () => ({ isPackaged: false }) },
  PATHS: { RESOURCES_FOLDER: "/mock/resources" },
  Screen: {},
  Tray: vi.fn(),
  Utils: { setDockIconVisible: vi.fn(), quit: mocks.quit, showMessageBox: mocks.message },
}))
vi.mock("./daemon.ts", () => ({
  DesktopDaemon: class {
    config = { root: "/mock/config", endpoint: "mock-endpoint" }
    connect = mocks.connect
    close = mocks.close
  },
}))
vi.mock("./instance.ts", () => ({ desktopInstance: mocks.instance }))
vi.mock("./cli.ts", () => ({ installDesktopCLI: vi.fn() }))
vi.mock("./webview-preferences.ts", () => ({ enableHighRefreshRate: vi.fn() }))
vi.mock("./host.ts", () => ({
  desktopPausePath: () => "/mock/paused",
  isWebServerChange: () => false,
  pauseDesktop: vi.fn(),
}))

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  mocks.signals.clear()
  mocks.close.mockResolvedValue(undefined)
  vi.stubEnv("NEWSNEXT_DEV_WEB_URL", "http://127.0.0.1:3012")
  vi.stubEnv("NEWSNEXT_DESKTOP_PRODUCTION", "0")
  vi.stubEnv("NEWSNEXT_DESKTOP_BACKGROUND", "0")
  const once = process.once.bind(process)
  vi.spyOn(process, "once").mockImplementation((event: string, listener) => {
    if (event === "SIGTERM" || event === "SIGINT") {
      mocks.signals.set(event, listener as () => void)
      return process
    }
    return Reflect.apply(once, process, [event, listener])
  })
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(process.stdout, "write").mockImplementation(() => true)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function serverResponse(): Response {
  return Response.json({ app: "newsnext-app", endpoint: "mock-endpoint" })
}

it("stops startup when watch terminates the App during the Vite probe", async () => {
  const probe = Promise.withResolvers<Response>()
  vi.stubGlobal("fetch", vi.fn(() => probe.promise))
  await import("./index.ts")
  mocks.signals.get("SIGTERM")!()
  probe.resolve(serverResponse())
  await vi.waitFor(() => expect(mocks.quit).toHaveBeenCalledOnce())
  await new Promise(resolve => setImmediate(resolve))
  expect(mocks.instance).not.toHaveBeenCalled()
  expect(mocks.connect).not.toHaveBeenCalled()
  expect(console.error).not.toHaveBeenCalled()
  expect(mocks.message).not.toHaveBeenCalled()
})

it("releases an instance acquired after shutdown without opening a window", async () => {
  const ownership = Promise.withResolvers<() => Promise<void>>()
  const release = vi.fn().mockResolvedValue(undefined)
  mocks.instance.mockReturnValue(ownership.promise)
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(serverResponse()))
  await import("./index.ts")
  await vi.waitFor(() => expect(mocks.instance).toHaveBeenCalledOnce())
  mocks.signals.get("SIGTERM")!()
  ownership.resolve(release)
  await vi.waitFor(() => expect(release).toHaveBeenCalledOnce())
  expect(mocks.window).not.toHaveBeenCalled()
  expect(mocks.connect).not.toHaveBeenCalled()
  expect(console.error).not.toHaveBeenCalled()
})

it("still reports genuine startup failures before shutdown begins", async () => {
  vi.useFakeTimers()
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Connection refused")))
  await import("./index.ts")
  await vi.advanceTimersByTimeAsync(10000)
  await vi.waitFor(() => expect(mocks.message).toHaveBeenCalledOnce())
  expect(console.error).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("Web development server unavailable") }))
})

it("waits for Vite to start alongside the native host", async () => {
  vi.useFakeTimers()
  vi.stubEnv("NEWSNEXT_DESKTOP_BACKGROUND", "1")
  mocks.instance.mockResolvedValue(undefined)
  const probe = vi.fn()
    .mockRejectedValueOnce(new Error("Connection refused"))
    .mockResolvedValue(serverResponse())
  vi.stubGlobal("fetch", probe)
  await import("./index.ts")
  await vi.advanceTimersByTimeAsync(100)
  expect(probe).toHaveBeenCalledTimes(2)
  expect(mocks.instance).toHaveBeenCalledOnce()
  expect(mocks.message).not.toHaveBeenCalled()
})

it("does not report an in-flight daemon connection canceled by watch shutdown", async () => {
  const connection = Promise.withResolvers<string>()
  vi.stubEnv("NEWSNEXT_DESKTOP_BACKGROUND", "1")
  mocks.instance.mockResolvedValue(vi.fn().mockResolvedValue(undefined))
  mocks.connect.mockReturnValue(connection.promise)
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(serverResponse()))
  await import("./index.ts")
  await vi.waitFor(() => expect(mocks.connect).toHaveBeenCalledOnce())
  mocks.signals.get("SIGTERM")!()
  connection.reject(new Error("NewsNext is closing"))
  await vi.waitFor(() => expect(mocks.quit).toHaveBeenCalledOnce())
  await new Promise(resolve => setImmediate(resolve))
  expect(console.error).not.toHaveBeenCalled()
  expect(mocks.message).not.toHaveBeenCalled()
})
