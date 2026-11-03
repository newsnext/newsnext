import { afterEach, expect, it, vi } from "vitest"

const host = vi.hoisted(() => ({
  connect: vi.fn(async () => ({ backend: "http://127.0.0.1:7332", token: "radar-session" })),
  rendered: vi.fn(async () => {}),
  close: vi.fn(async () => {}),
  openApp: vi.fn(async () => {}),
  showRadar: true,
}))
vi.mock("@/lib/mygo.gen", () => ({ Radar: host }))
vi.mock("./main", () => ({ mountRadarWindow: vi.fn(async () => {
  document.getElementById("root")!.textContent = "Radar"
  return host.showRadar
}) }))

afterEach(() => vi.unstubAllGlobals())

it.each([true, false])("only reveals the hidden native window when mounting returns %s", async (showRadar) => {
  vi.resetModules()
  vi.clearAllMocks()
  host.showRadar = showRadar
  const root = document.createElement("div")
  root.id = "root"
  document.body.append(root)
  const frame = vi.fn()
  vi.stubGlobal("requestAnimationFrame", frame)
  Object.defineProperty(document, "fonts", { configurable: true, value: { ready: Promise.resolve() } })
  try {
    await import("./bootstrap")
    await vi.waitFor(() => expect(host.connect).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(root.textContent).toBe("Radar"))
    if (showRadar) await vi.waitFor(() => expect(host.rendered).toHaveBeenCalledOnce())
    else expect(host.rendered).not.toHaveBeenCalled()
    expect(root.textContent).toBe("Radar")
    expect(frame).not.toHaveBeenCalled()
  } finally {
    root.remove()
  }
})
