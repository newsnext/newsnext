import { afterEach, beforeEach, expect, it, vi } from "bun:test"

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  create: vi.fn(),
  get: vi.fn(),
  remove: vi.fn(),
  inject: vi.fn(),
  createAlarm: vi.fn(),
  clearAlarm: vi.fn(),
}))
let session: Record<string, unknown>
vi.mock("@wxt-dev/browser", () => ({
  browser: {
    windows: { getAll: async () => [{ id: 3, incognito: true, focused: true }, { id: 5, incognito: false }] },
    tabs: { query: mocks.query, create: mocks.create, get: mocks.get, remove: mocks.remove },
    scripting: { executeScript: mocks.inject },
    alarms: { create: mocks.createAlarm, clear: mocks.clearAlarm },
    storage: { session: {
      set: async (values: Record<string, unknown>) => {
        Object.assign(session, values)
      },
      get: async (key: string) => ({ [key]: session[key] }),
      remove: async (key: string) => {
        delete session[key]
      },
    } },
  },
}))
const { expireRequestTabAlarm, forgetRequestTab, tabFetch, withRequestTab } = await import("./tab-fetch")
const page = "https://page.example/home"
const requestPage = new URL(page)
const address = new URL("https://api.example/items")
const tab = { id: 7, status: "complete", url: page }
const alarmName = "request-tab:7"
const maxBody = 16 * 1024 * 1024

beforeEach(() => {
  session = {}
  mocks.query.mockResolvedValue([tab])
  mocks.get.mockResolvedValue(tab)
  mocks.create.mockResolvedValue(tab)
  mocks.remove.mockResolvedValue(undefined)
  mocks.inject.mockImplementation(async ({ func, args }) => [{ result: JSON.parse(JSON.stringify(await func(...args) ?? null)) }])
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
  expect(mocks.create).toHaveBeenCalledWith({ url: page, active: false, windowId: 5 })
  expect(mocks.inject).toHaveBeenCalledWith(expect.objectContaining({ target: { tabId: 7 } }))
  expect(fetch).toHaveBeenCalledWith(address.href, expect.objectContaining({ method: "POST", credentials: "include", redirect: "error", body: new Uint8Array([1, 254]) }))
  expect([...new Uint8Array(await new Response(response.body).arrayBuffer())]).toEqual([0, 255, 10])
})

it("checks the origin again inside the selected tab", async () => {
  vi.stubGlobal("location", new URL("https://other.example/"))
  const fetch = vi.fn()
  vi.stubGlobal("fetch", fetch)
  await expect(tabFetch(page, address, {}, Date.now() + 1000, maxBody, new AbortController().signal)).rejects.toMatchObject({ code: "BROWSER_PERMISSION_DENIED" })
  expect(mocks.create).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it("preserves isolated failures as serializable data and distinguishes a closed tab", async () => {
  const run = () => tabFetch(page, address, {}, Date.now() + 1000, 3, new AbortController().signal)
  vi.stubGlobal("fetch", vi.fn()
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockRejectedValueOnce(new TypeError("fetch failed", { cause: { code: "EAI_AGAIN" } }))
    .mockResolvedValueOnce(new Response("large")))
  await expect(run()).rejects.toMatchObject({ code: "BROWSER_FETCH_FAILED" })
  await expect(run()).rejects.toMatchObject({ code: "BROWSER_NETWORK_TRANSIENT" })
  await expect(run()).rejects.toMatchObject({ code: "BROWSER_RESPONSE_TOO_LARGE" })
  mocks.inject.mockResolvedValueOnce([{ result: { error: { code: "BROWSER_NETWORK_TRANSIENT", message: "retry" } } }])
  await expect(run()).rejects.toMatchObject({ code: "BROWSER_FETCH_FAILED" })
  mocks.inject.mockRejectedValueOnce(new Error("Injection failed"))
  await expect(run()).rejects.toMatchObject({ code: "BROWSER_TAB_UNAVAILABLE" })
  mocks.get.mockResolvedValueOnce(tab).mockRejectedValueOnce(new Error("Gone"))
  mocks.inject.mockResolvedValueOnce([])
  await expect(run()).rejects.toMatchObject({ code: "BROWSER_TAB_CLOSED" })
})

it("never reports a mid-body disconnect as a retryable connection error", async () => {
  const disconnect = new TypeError("connection lost", { cause: { code: "ECONNRESET" } })
  vi.stubGlobal("fetch", async () => new Response(new ReadableStream({
    start(controller) {
      controller.error(disconnect)
    },
  })))
  await expect(tabFetch(page, address, {}, Date.now() + 1000, maxBody, new AbortController().signal))
    .rejects.toMatchObject({ code: "BROWSER_FETCH_FAILED" })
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

it("closes an extension-opened tab one minute after creation", async () => {
  mocks.query.mockResolvedValue([])
  const before = Date.now()
  await withRequestTab(requestPage, new AbortController().signal, async () => {})
  const when = mocks.createAlarm.mock.calls[0]?.[1].when
  expect(mocks.createAlarm).toHaveBeenCalledExactlyOnceWith(alarmName, { when })
  expect(when).toBeGreaterThanOrEqual(before + 60_000)
  expect(when).toBeLessThanOrEqual(Date.now() + 60_000)
  expect(mocks.remove).not.toHaveBeenCalled()
  await expireRequestTabAlarm(alarmName)
  expect(mocks.remove).toHaveBeenCalledExactlyOnceWith(tab.id)
})

it("waits for all work in the request tab to finish before closing it", async () => {
  mocks.query.mockResolvedValueOnce([])
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  const firstStarted = Promise.withResolvers<void>()
  const secondStarted = Promise.withResolvers<void>()
  const signal = new AbortController().signal
  const firstUse = withRequestTab(requestPage, signal, () => {
    firstStarted.resolve()
    return first.promise
  })
  await firstStarted.promise
  const secondUse = withRequestTab(requestPage, signal, () => {
    secondStarted.resolve()
    return second.promise
  })
  await secondStarted.promise
  await expireRequestTabAlarm(alarmName)
  first.resolve()
  await firstUse
  expect(mocks.remove).not.toHaveBeenCalled()
  second.resolve()
  await secondUse
  expect(mocks.remove).toHaveBeenCalledExactlyOnceWith(tab.id)
})

it("leaves user tabs open, including request tabs adopted by the user", async () => {
  const signal = new AbortController().signal
  await withRequestTab(requestPage, signal, async () => {})
  await expireRequestTabAlarm(alarmName)
  expect(mocks.createAlarm).not.toHaveBeenCalled()
  mocks.query.mockResolvedValueOnce([])
  await withRequestTab(requestPage, signal, async () => {})
  await forgetRequestTab(tab.id)
  await expireRequestTabAlarm(alarmName)
  expect(mocks.clearAlarm).toHaveBeenCalledExactlyOnceWith(alarmName)
  expect(mocks.remove).not.toHaveBeenCalled()
})

it("does not reuse private render tabs for regular tab requests", async () => {
  mocks.query.mockResolvedValue([{ ...tab, incognito: true, id: 9 }, tab])
  const used = await withRequestTab(requestPage, new AbortController().signal, async id => id)
  expect(used).toBe(tab.id)
})
