/** @jest-environment happy-dom */
import { BROWSER_IDENTITY_META_NAME } from "@newsnext/application/browser-identity"
import { afterEach, expect, it, vi } from "bun:test"
import { hasBrowserIdentity, identifyBrowserPage } from "./page-identity"

const mocks = vi.hoisted(() => ({ query: vi.fn(), executeScript: vi.fn() }))
vi.mock("@wxt-dev/browser", () => ({ browser: { tabs: { query: mocks.query }, scripting: { executeScript: mocks.executeScript } } }))
afterEach(() => {
  document.querySelectorAll(`[name="${BROWSER_IDENTITY_META_NAME}"]`).forEach(marker => marker.remove())
  vi.resetAllMocks()
})

it("matches only the exact document challenge and origin", () => {
  const marker = document.createElement("meta")
  marker.name = BROWSER_IDENTITY_META_NAME
  marker.content = crypto.randomUUID().replaceAll("-", "")
  document.head.append(marker)
  expect(hasBrowserIdentity(location.origin, marker.content, marker.name)).toBe(true)
  expect(hasBrowserIdentity(location.origin, crypto.randomUUID().replaceAll("-", ""), marker.name)).toBe(false)
  expect(hasBrowserIdentity("https://example.com", marker.content, marker.name)).toBe(false)
  marker.remove()
  expect(hasBrowserIdentity(location.origin, marker.content, marker.name)).toBe(false)
})

it("queries only same-origin top-level tabs and tolerates tabs closing during identification", async () => {
  const request = { origin: "http://localhost:3012", challenge: crypto.randomUUID().replaceAll("-", "") }
  mocks.query.mockResolvedValue([
    { id: 1, url: `${request.origin}/board/one` },
    { id: 2, url: `${request.origin}/?settings=connections` },
    { id: 3, url: "http://localhost:7332/" },
    { id: 4, url: "https://example.com/" },
    { id: 5, url: "about:blank" },
    { url: `${request.origin}/` },
  ])
  mocks.executeScript.mockRejectedValueOnce(new Error("Tab closed")).mockResolvedValueOnce([{ frameId: 0, result: true }])
  expect(await identifyBrowserPage(request, new AbortController().signal)).toBe(true)
  expect(mocks.executeScript.mock.calls.map(([input]) => input.target)).toEqual([{ tabId: 1 }, { tabId: 2 }])
  expect(mocks.executeScript.mock.calls[1]![0]).toMatchObject({ func: hasBrowserIdentity, args: [request.origin, request.challenge, BROWSER_IDENTITY_META_NAME] })
})

it("does not accept a matching subframe as the application page", async () => {
  mocks.query.mockResolvedValue([{ id: 1, url: `${location.origin}/` }])
  mocks.executeScript.mockResolvedValue([{ frameId: 4, result: true }, { frameId: 0, result: false }])
  expect(await identifyBrowserPage({ origin: location.origin, challenge: crypto.randomUUID().replaceAll("-", "") }, new AbortController().signal)).toBe(false)
})

it("rejects invalid origins and cancelled requests before inspecting any tabs", async () => {
  await expect(identifyBrowserPage({ origin: "https://example.com/path", challenge: crypto.randomUUID().replaceAll("-", "") }, new AbortController().signal)).rejects.toThrow(/origin/)
  await expect(identifyBrowserPage({ origin: location.origin, challenge: "guess" }, new AbortController().signal)).rejects.toThrow(/Invalid/)
  await expect(identifyBrowserPage({ origin: location.origin, challenge: crypto.randomUUID().replaceAll("-", "") }, AbortSignal.abort())).rejects.toThrow()
  expect(mocks.query).not.toHaveBeenCalled()
})
