import { afterEach, expect, it, vi } from "vitest"
import { waitForDevelopmentServer } from "./frontend"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it("waits for the already-running Vite server without starting a process", async () => {
  vi.useFakeTimers()
  const request = vi.fn().mockRejectedValueOnce(new Error("starting")).mockResolvedValue(new Response(null, { status: 200 }))
  vi.stubGlobal("fetch", request)
  const ready = waitForDevelopmentServer("http://127.0.0.1:3012", new AbortController().signal)
  await vi.advanceTimersByTimeAsync(250)
  await ready
  expect(request).toHaveBeenCalledTimes(2)
  expect(request.mock.calls[1]).toEqual(["http://127.0.0.1:3012", expect.objectContaining({ method: "HEAD", redirect: "error" })])
})

it("cancels startup immediately when development shuts down", async () => {
  const lifetime = new AbortController()
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 503 })))
  const ready = waitForDevelopmentServer("http://127.0.0.1:3012", lifetime.signal)
  const rejected = expect(ready).rejects.toMatchObject({ name: "AbortError" })
  lifetime.abort()
  await rejected
})

it("reports the startup command when Vite remains unavailable", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 503 })))
  await expect(waitForDevelopmentServer("http://127.0.0.1:3012", new AbortController().signal, 10)).rejects.toThrow("bun run dev:web")
})
