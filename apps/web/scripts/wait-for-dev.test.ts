import { afterEach, expect, it, vi } from "vitest"
import { waitForDevelopmentServer } from "./wait-for-dev"

afterEach(() => vi.unstubAllGlobals())

it("waits for the NewsNext development marker instead of accepting another server", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ app: "another-app" })).mockResolvedValueOnce(Response.json({ app: "newsnext-app" }))
  vi.stubGlobal("fetch", fetch)
  await waitForDevelopmentServer("http://127.0.0.1:3012", new AbortController().signal)
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(String(fetch.mock.calls[0][0])).toBe("http://127.0.0.1:3012/__newsnext_dev")
})

it("reports unavailable Vite and supports cancellation", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")))
  await expect(waitForDevelopmentServer("http://127.0.0.1:3012", new AbortController().signal, 10)).rejects.toThrow("NewsNext Vite is unavailable")
  const lifetime = new AbortController()
  lifetime.abort(new Error("cancelled"))
  await expect(waitForDevelopmentServer("http://127.0.0.1:3012", lifetime.signal)).rejects.toThrow("cancelled")
})
