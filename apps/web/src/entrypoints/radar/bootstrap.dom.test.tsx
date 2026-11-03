import { afterEach, expect, it, vi } from "vitest"

const host = vi.hoisted(() => ({
  connect: vi.fn(async () => ({ backend: "http://127.0.0.1:7332", token: "radar-session" })),
  rendered: vi.fn(async () => {}),
  close: vi.fn(async () => {}),
  openApp: vi.fn(async () => {}),
}))
vi.mock("@/lib/mygo.gen", () => ({ Radar: host }))
vi.mock("./main", () => ({ mountRadarWindow: vi.fn(async () => {
  document.getElementById("root")!.textContent = "Radar"
}) }))

afterEach(() => vi.unstubAllGlobals())

it("reveals the hidden native window without waiting for animation frames", async () => {
  const root = document.createElement("div")
  root.id = "root"
  document.body.append(root)
  const frame = vi.fn()
  vi.stubGlobal("requestAnimationFrame", frame)
  Object.defineProperty(document, "fonts", { configurable: true, value: { ready: Promise.resolve() } })
  try {
    await import("./bootstrap")
    await vi.waitFor(() => expect(host.rendered).toHaveBeenCalledOnce())
    expect(root.textContent).toBe("Radar")
    expect(frame).not.toHaveBeenCalled()
  } finally {
    root.remove()
  }
})
