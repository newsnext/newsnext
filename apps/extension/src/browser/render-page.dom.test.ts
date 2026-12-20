/** @jest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "bun:test"

const mocks = vi.hoisted(() => ({ create: vi.fn(), get: vi.fn(), remove: vi.fn(), inject: vi.fn() }))
vi.mock("@wxt-dev/browser", () => ({
  browser: {
    windows: { getAll: async () => [{ id: 4, incognito: true, focused: true }, { id: 5, incognito: false }] },
    tabs: { create: mocks.create, get: mocks.get, remove: mocks.remove },
    scripting: { executeScript: mocks.inject },
  },
}))
const { renderPage } = await import("./render-page")
const url = new URL("https://example.test/list?q=1")
const input = { url: url.href, method: "GET", headers: [], render: { waitFor: "" } }
const tab = { id: 13, incognito: false, url: url.href, status: "complete" }
const render = (waitFor = "", signal = new AbortController().signal, limit = 4096, timeout = 2000) =>
  renderPage(url, { ...input, render: { waitFor } }, Date.now() + timeout, limit, signal)

beforeEach(() => {
  mocks.create.mockResolvedValue(tab)
  mocks.get.mockResolvedValue(tab)
  mocks.remove.mockResolvedValue(undefined)
  mocks.inject.mockImplementation(async ({ func, args }) => [{ result: JSON.parse(JSON.stringify(await func(...args))) }])
  vi.stubGlobal("location", url)
  vi.stubGlobal("performance", { getEntriesByType: () => [{ responseStatus: 200 }] })
})
afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it("waits for dynamic content in a dedicated background tab and returns the rendered document", async () => {
  const pending = render("article a")
  await vi.waitFor(() => expect(mocks.inject).toHaveBeenCalled())
  document.body.innerHTML = "<article><a>标题</a></article>"
  const response = await pending
  expect(mocks.create).toHaveBeenCalledExactlyOnceWith({ url: url.href, active: false, windowId: 5 })
  expect(mocks.inject).toHaveBeenCalledWith(expect.objectContaining({ world: "ISOLATED", target: { tabId: 13 } }))
  expect(response.headers.get("content-type")).toContain("text/html")
  expect(await new Response(response.body).text()).toBe(document.documentElement.outerHTML)
  expect(mocks.remove).toHaveBeenCalledExactlyOnceWith(13)
})

it("preserves the navigation status without a selector", async () => {
  vi.stubGlobal("performance", { getEntriesByType: () => [{ responseStatus: 403 }] })
  expect((await render()).status).toBe(403)
})

it("returns a known HTTP failure without waiting for the success selector", async () => {
  vi.stubGlobal("performance", { getEntriesByType: () => [{ responseStatus: 503 }] })
  document.body.textContent = "Service unavailable"
  const response = await render("article")
  expect(response.status).toBe(503)
  expect(await new Response(response.body).text()).toContain("Service unavailable")
  expect(mocks.remove).toHaveBeenCalledExactlyOnceWith(13)
})

it("rejects a different page before injection or after extraction", async () => {
  const moved = { ...tab, url: "https://example.test/account" }
  mocks.get.mockResolvedValueOnce(moved)
  await expect(render()).rejects.toThrow("changed URL")
  expect(mocks.inject).not.toHaveBeenCalled()
  mocks.get.mockResolvedValueOnce(tab).mockResolvedValueOnce(moved)
  await expect(render()).rejects.toThrow("changed URL")
  expect(mocks.remove).toHaveBeenCalledTimes(2)
})

it("closes the temporary tab on selector timeout and bounds UTF-8 bytes", async () => {
  await expect(render(".absent", undefined, 4096, 80)).rejects.toMatchObject({ code: "BROWSER_SELECTOR_NOT_FOUND" })
  document.body.textContent = "中文".repeat(50)
  await expect(render("", undefined, document.documentElement.outerHTML.length)).rejects.toMatchObject({ code: "BROWSER_RESPONSE_TOO_LARGE" })
  expect(mocks.remove).toHaveBeenCalledTimes(2)
})

it("distinguishes invalid render selectors from redirected documents", async () => {
  const query = vi.spyOn(document, "querySelector").mockImplementationOnce(() => {
    throw new DOMException("Invalid selector", "SyntaxError")
  })
  try {
    await expect(render("[")).rejects.toMatchObject({ code: "BROWSER_INVALID_REQUEST" })
  } finally {
    query.mockRestore()
  }
  vi.stubGlobal("performance", { getEntriesByType: () => [{ redirectCount: 1 }] })
  await expect(render()).rejects.toMatchObject({ code: "BROWSER_RENDER_FAILED" })
  expect(mocks.remove).toHaveBeenCalledTimes(2)
})

it("cancels a pending injection without waiting for the page", async () => {
  mocks.inject.mockReturnValue(new Promise(() => {}))
  const controller = new AbortController()
  const pending = render("article", controller.signal)
  await vi.waitFor(() => expect(mocks.inject).toHaveBeenCalled())
  controller.abort()
  await expect(pending).rejects.toMatchObject({ name: "AbortError" })
  expect(mocks.remove).toHaveBeenCalledExactlyOnceWith(13)
})

it("rejects incompatible requests before opening any page", async () => {
  for (const patch of [{ method: "POST" }, { credentials: "include" }, { headers: [["X-Test", "value"]] }, { context: url.href }]) {
    await expect(renderPage(url, { ...input, ...patch }, Date.now() + 500, 4096, new AbortController().signal)).rejects.toThrow("Invalid render")
  }
  expect(mocks.create).not.toHaveBeenCalled()
})
