/** @jest-environment happy-dom */
import { BROWSER_IDENTITY_META_NAME } from "@newsnext/application/browser-identity"
import { afterEach, expect, it, vi } from "bun:test"
import { identifyCurrentBrowser } from "./use-current-browser"

const mocks = vi.hoisted(() => ({ call: vi.fn() }))
vi.mock("@/lib/daemon", () => ({ daemonCall: mocks.call }))
afterEach(() => {
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

it("places a temporary document challenge before identification and removes it after success", async () => {
  vi.spyOn(crypto, "randomUUID").mockImplementation(() => {
    throw new Error("Secure context required")
  })
  const signal = new AbortController().signal
  mocks.call.mockImplementation(async (method, request, receivedSignal) => {
    const marker = document.querySelector<HTMLMetaElement>(`meta[name="${BROWSER_IDENTITY_META_NAME}"]`)!
    expect(marker).not.toBeNull()
    expect(method).toBe("app.identifyBrowser")
    expect(request).toEqual({ origin: location.origin, challenge: marker.content })
    expect(marker.content).toMatch(/^[0-9a-f]{32}$/)
    expect(receivedSignal).toBe(signal)
    return "this-browser"
  })
  expect(await identifyCurrentBrowser(signal)).toBe("this-browser")
  expect(document.getElementsByName(BROWSER_IDENTITY_META_NAME)).toHaveLength(0)
})

it("removes the document challenge when identification fails", async () => {
  mocks.call.mockRejectedValue(new Error("Disconnected"))
  await expect(identifyCurrentBrowser(new AbortController().signal)).rejects.toThrow("Disconnected")
  expect(document.getElementsByName(BROWSER_IDENTITY_META_NAME)).toHaveLength(0)
})
