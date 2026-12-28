import { expect, it, vi } from "bun:test"
import { runInNewContext } from "node:vm"

const worker = await Bun.file(new URL("./service-worker.js", import.meta.url)).text()
const origin = "https://web.newsnext.app"
const paths = ["/assets/main-12345678.js", "/icon/red.svg", "/theme-init.js"] as const

function runtime() {
  const handlers = new Map<string, (event: object) => void>()
  const addAll = vi.fn(async (_requests: Request[]) => {})
  const skipWaiting = vi.fn()
  const postMessage = vi.fn()
  const fetch = vi.fn(async () => new Response("network"))
  const generations = new Set(["other", "newsnext-web-oldest", "newsnext-web-old", "newsnext-web-new"])
  const caches = {
    open: async () => ({ addAll, keys: async () => [] }),
    keys: async () => [...generations],
    delete: vi.fn((key: string) => generations.delete(key)),
    match: vi.fn(async (_request: Request, options: MultiCacheQueryOptions) => {
      if (options.cacheName === "newsnext-web-oldest") return undefined
      return new Response(options.cacheName)
    }),
  }
  runInNewContext(worker, {
    URL,
    Response,
    fetch,
    caches,
    skipWaiting,
    location: { origin },
    navigator: { language: "en" },
    precache: { paths, version: "new" },
    Request: class extends Request {
      constructor(path: string, options: RequestInit) {
        super(new URL(path, origin), options)
      }
    },
    registration: {},
    clients: { claim: vi.fn(), matchAll: async () => [{ postMessage }] },
    addEventListener: (name: string, handle: (event: object) => void) => handlers.set(name, handle),
  })
  function dispatch(name: string, fields: object = {}) {
    let response: Promise<Response> | undefined
    const capture = (value: Promise<Response>) => {
      response = value
    }
    handlers.get(name)!({ ...fields, respondWith: capture, waitUntil: capture })
    return response
  }
  function request(path: string, mode = "cors", destination = "script", preloadResponse?: Response) {
    return dispatch("fetch", { request: { mode, method: "GET", destination, headers: new Headers(), url: new URL(path, origin).href }, preloadResponse })
  }
  return { dispatch, request, fetch, caches, addAll, skipWaiting, postMessage }
}

it("activates automatically only after a complete installation and then notifies windows", async () => {
  const { dispatch, addAll, skipWaiting, caches, postMessage } = runtime()
  addAll.mockRejectedValueOnce(new Error("missing chunk"))
  await expect(dispatch("install")).rejects.toThrow("missing chunk")
  expect(caches.delete).toHaveBeenCalledWith("newsnext-web-new")
  expect(skipWaiting).not.toHaveBeenCalled()
  expect(postMessage).not.toHaveBeenCalled()
  caches.delete.mockClear()
  await dispatch("install")
  expect(addAll.mock.calls[1]![0].map(request => [new URL(request.url).pathname, request.cache])).toEqual([
    [paths[0], "default"],
    [paths[1], "reload"],
    [paths[2], "reload"],
  ])
  expect(postMessage).not.toHaveBeenCalled()
  expect(skipWaiting).toHaveBeenCalledOnce()
  await dispatch("activate")
  expect(caches.delete.mock.calls).toEqual([["newsnext-web-oldest"]])
  expect(postMessage).toHaveBeenCalledWith({ type: "newsnext-version", version: "new" })
})

it("serves static assets but leaves daemon requests, widgets and other origins alone", async () => {
  const { request, fetch, caches } = runtime()
  for (const path of paths)
    expect(await (await request(path))?.text()).toBe("newsnext-web-new")
  expect(await (await request("/assets/lazy-abcdefgh.js"))?.text()).toBe("newsnext-web-old")
  expect(fetch).not.toHaveBeenCalled()
  caches.match.mockRejectedValueOnce(new Error("cache unavailable"))
  expect(await (await request("/theme-init.js"))?.text()).toBe("network")
  for (const path of ["/api/live", "/widgets/example/index.html", "/icon/red.svg?x=1", "http://localhost:7332/api/rpc", "https://example.org/theme-init.js"])
    expect(request(path)).toBeUndefined()
})

it("uses the navigation preload once and only falls back on network failure", async () => {
  const { request, fetch } = runtime()
  const denied = new Response("Forbidden", { status: 403 })
  expect(await request("/", "navigate", "document", denied)).toBe(denied)
  expect(fetch).not.toHaveBeenCalled()
  fetch.mockRejectedValueOnce(new TypeError("Offline"))
  expect(await (await request("/board/main?connect", "navigate", "document"))?.text()).toContain("Retry")
  expect(request("/", "navigate", "iframe")).toBeUndefined()
  expect(request("/api/live", "navigate", "document")).toBeUndefined()
})
