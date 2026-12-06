import { afterEach, beforeEach, expect, it, vi } from "bun:test"

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  create: vi.fn(),
  get: vi.fn(),
  inject: vi.fn(),
}))
vi.mock("@wxt-dev/browser", () => ({
  browser: {
    tabs: { query: mocks.query, create: mocks.create, get: mocks.get },
    scripting: { executeScript: mocks.inject },
  },
}))
const { tabFetch } = await import("./tab-fetch")
const page = "https://page.example/home"
const address = new URL("https://api.example/items")
const tab = { id: 7, status: "complete", url: page }
const maxBody = 16 * 1024 * 1024

beforeEach(() => {
  mocks.query.mockResolvedValue([tab])
  mocks.get.mockResolvedValue(tab)
  mocks.create.mockResolvedValue(tab)
  mocks.inject.mockImplementation(async ({ func, args }) => [{ result: await func(...args) }])
  vi.stubGlobal("location", new URL(page))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it("opens the configured page when necessary and runs the fetch in that tab", async () => {
  mocks.query.mockResolvedValue([])
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => ({
    status: 200,
    statusText: "OK",
    url: address.href,
    headers: new Headers({ "Content-Type": "application/octet-stream" }),
    body: new Response(new Uint8Array([0, 255, 10])).body,
  }))
  vi.stubGlobal("fetch", fetch)
  const signal = new AbortController().signal
  const response = await tabFetch(page, address, {
    method: "POST",
    credentials: "include",
    headers: [["content-type", "application/octet-stream"]],
    body: new Uint8Array([1, 254]).buffer,
  }, Date.now() + 1000, maxBody, signal)
  expect(mocks.create).toHaveBeenCalledWith({ url: page, active: false })
  expect(mocks.inject).toHaveBeenCalledWith(expect.objectContaining({ target: { tabId: 7 } }))
  expect(fetch).toHaveBeenCalledWith(address.href, expect.objectContaining({ method: "POST", credentials: "include", redirect: "error", body: new Uint8Array([1, 254]) }))
  expect([...new Uint8Array(await new Response(response.body).arrayBuffer())]).toEqual([0, 255, 10])
})

it("checks the origin again inside the selected tab", async () => {
  vi.stubGlobal("location", new URL("https://other.example/"))
  const fetch = vi.fn()
  vi.stubGlobal("fetch", fetch)
  await expect(tabFetch(page, address, {}, Date.now() + 1000, maxBody, new AbortController().signal)).rejects.toThrow("changed origin")
  expect(mocks.create).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it("cancels the request running inside the tab", async () => {
  const started = Promise.withResolvers<AbortSignal>()
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
    started.resolve(init.signal!)
    return new Promise((_resolve, reject) => {
      init.signal!.addEventListener("abort", () => reject(init.signal!.reason), { once: true })
    })
  })
  const controller = new AbortController()
  const pending = tabFetch(page, address, {}, Date.now() + 1000, maxBody, controller.signal)
  const pageSignal = await started.promise
  controller.abort()
  await expect(pending).rejects.toHaveProperty("name", "AbortError")
  expect(pageSignal.aborted).toBe(true)
  expect(mocks.create).not.toHaveBeenCalled()
})
