import { beforeEach, expect, it, vi } from "bun:test"
import { loadProxyImage } from "./image"

const daemonFetch = vi.hoisted(() => vi.fn())
vi.mock("./daemon", () => ({ daemonFetch }))
beforeEach(() => vi.resetAllMocks())

it.each(["daemon", "browser"])("reads the %s image transport", async (transport) => {
  daemonFetch.mockResolvedValue(new Response("image", { headers: { "Content-Type": "image/png", "X-NewsNext-Image-Transport": transport } }))
  const result = await loadProxyImage("https://image.test/avatar.png", new AbortController().signal)
  expect(result.browserDependent).toBe(transport === "browser")
  expect(result.blob.type).toBe("image/png")
})

it.each([undefined, "native", "unknown"])("rejects missing or unsupported transport %s", async (transport) => {
  daemonFetch.mockResolvedValue(new Response("image", { headers: transport ? { "X-NewsNext-Image-Transport": transport } : {} }))
  await expect(loadProxyImage("https://image.test/avatar.png", new AbortController().signal)).rejects.toThrow("Invalid image proxy transport")
})
