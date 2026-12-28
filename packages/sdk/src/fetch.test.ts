import { afterEach, describe, expect, it, vi } from "bun:test"
import { prepareFetch } from "./client/fetch-options"
import { createFetch, HTTPError } from "./fetch"

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("createFetch", () => {
  it("preserves the transport's default retry policy unless a count is explicit", () => {
    const url = "https://example.test/"
    expect(prepareFetch(url, {}, {})).toMatchObject({ timeout: 10000, retry: undefined })
    expect(prepareFetch(url, { retry: 2 }, { retry: undefined }).retry).toBe(2)
    expect(prepareFetch(url, { retry: 2 }, { retry: 0 }).retry).toBe(0)
  })

  it("combines the execution signal with a request signal", async () => {
    let fetchSignal: AbortSignal | undefined
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      fetchSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined) ?? undefined
      return new Promise<Response>((_resolve, reject) => {
        fetchSignal?.addEventListener("abort", () => reject(fetchSignal?.reason), { once: true })
      })
    })
    vi.stubGlobal("fetch", fetchMock)

    const execution = new AbortController()
    const request = new AbortController()
    const response = createFetch({ signal: execution.signal })("https://signals.example/items", {
      retry: 0,
      signal: request.signal,
      timeout: false,
    })

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce())
    expect(fetchSignal).not.toBe(execution.signal)
    expect(fetchSignal).not.toBe(request.signal)

    request.abort()
    await expect(response).rejects.toMatchObject({ name: "AbortError" })
    expect(execution.signal.aborted).toBe(false)
  })

  it("passes normalized requests to the selected fetch implementation", async () => {
    const browserFetch = vi.fn(async (_input: RequestInfo | URL) => new Response("{}", {
      headers: { "content-type": "application/json" },
    }))
    const nativeFetch = vi.fn()
    vi.stubGlobal("fetch", nativeFetch)

    await createFetch({ fetch: browserFetch })("https://validation.example/items", {
      searchParams: { q: "news" },
    })
      .json()

    expect(browserFetch).toHaveBeenCalledOnce()
    expect(browserFetch.mock.calls[0]?.[0]).toHaveProperty("url", "https://validation.example/items?q=news")
    expect(nativeFetch).not.toHaveBeenCalled()
  })
})

function createTestFetch(send: (request: Request, signal: AbortSignal) => Promise<Response>) {
  return createFetch({
    fetch: async (input, init) => {
      const request = new Request(input, init)
      return send(request, request.signal)
    },
  })
}

function reply(body: string, options: ResponseInit = {}): Response {
  const bytes = Uint8Array.from(body, character => character.charCodeAt(0))
  return new Response(options.status === 204 ? null : bytes, { headers: { "content-type": "application/json" }, ...options })
}

describe("injected fetch transport", () => {
  it("normalizes fetch options before sending one browser request", async () => {
    const send = vi.fn(async (_request: Request) => reply("{\"title\":\"News\"}"))
    const fetch = createTestFetch(send)

    await expect(fetch("https://example.test/items", {
      searchParams: { page: 2 },
      headers: { "X-NewsNext-Test": "yes" },
    }).json()).resolves.toEqual({ title: "News" })
    expect(send).toHaveBeenCalledOnce()
    const request = send.mock.calls[0]![0]
    expect(request).toMatchObject({ url: "https://example.test/items?page=2", method: "GET", credentials: "include" })
    expect(request.headers.get("x-newsnext-test")).toBe("yes")
    expect(request).not.toHaveProperty("searchParams")
    expect(request).not.toHaveProperty("retry")
  })

  it("preserves JSON request bytes and binary response bytes", async () => {
    const send = vi.fn(async (_request: Request) => reply("\x00\xFF\x80", { headers: [] }))
    const fetch = createTestFetch(send)
    const response = await fetch("https://example.test/items", { method: "POST", json: { title: "新闻" } })
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([0, 255, 128]))
    const request = send.mock.calls[0]?.[0]
    expect(await request!.text()).toBe("{\"title\":\"新闻\"}")
    expect(request?.headers.get("content-type")).toBe("application/json")
    expect(request?.method).toBe("POST")
  })

  it("handles errors from an injected transport without retrying the request", async () => {
    const send = vi.fn(async () => reply("{\"error\":\"busy\"}", { status: 503 }))
    const fetch = createTestFetch(send)
    const pending = fetch("https://example.test/items", { retry: 1 })
    await expect(pending).rejects.toBeInstanceOf(HTTPError)
    await expect(pending).rejects.toMatchObject({ data: { error: "busy" } })
    expect(send).toHaveBeenCalledOnce()
    const response = await fetch("https://example.test/items", { retry: 0, throwHttpErrors: false })
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: "busy" })
  })

  it("leaves timeouts and transient network failures to the injected transport", async () => {
    const failure = new TypeError("fetch failed", { cause: { code: "ECONNRESET" } })
    const send = vi.fn(async (request: Request) => {
      expect(request.headers.has("x-newsnext-fetch-policy")).toBe(false)
      await Bun.sleep(10)
      expect(request.signal.aborted).toBe(false)
      throw failure
    })
    await expect(createTestFetch(send)("https://example.test/items", { timeout: 1, retry: 1 })).rejects.toBe(failure)
    expect(send).toHaveBeenCalledOnce()
  })

  it("forwards request cancellation to the browser transport", async () => {
    const signals: AbortSignal[] = []
    const fetch = createTestFetch(async (_request, signal) => {
      signals.push(signal)
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true })
      })
    })
    const controller = new AbortController()
    const aborted = fetch("https://example.test/items", { signal: controller.signal, retry: 0 })
    const rejection = expect(aborted).rejects.toMatchObject({ name: "AbortError" })
    await vi.waitFor(() => expect(signals).toHaveLength(1))
    controller.abort()
    await rejection
    expect(signals[0]?.aborted).toBe(true)

    await expect(fetch("https://example.test/items", { signal: controller.signal })).rejects.toBe(controller.signal.reason)
    expect(signals).toHaveLength(1)
  })

  it("releases a response returned by an injected transport after cancellation", async () => {
    const controller = new AbortController()
    const cancel = vi.fn()
    const fetch = createTestFetch(async () => {
      controller.abort(new Error("stop"))
      return new Response(new ReadableStream({ cancel }))
    })
    await expect(fetch("https://example.test/items", { signal: controller.signal })).rejects.toBe(controller.signal.reason)
    expect(cancel).toHaveBeenCalledOnce()
  })

  it("allows replacing browser fetch with native fetch", async () => {
    const browser = vi.fn(async () => reply("{}"))
    const native = vi.fn(async () => new Response("{\"native\":true}"))
    const fetch = createTestFetch(browser).extend({ fetch: native })
    await expect(fetch("https://example.test/items").json()).resolves.toEqual({ native: true })
    expect(native).toHaveBeenCalledOnce()
    expect(browser).not.toHaveBeenCalled()
  })

  it("returns bodyless Responses for HEAD and 204", async () => {
    const fetch = createTestFetch(async () => reply("", { status: 204, statusText: "No Content" }))
    const response = await fetch("https://example.test/items", { method: "HEAD" })
    expect(response.body).toBeNull()
    expect(await response.text()).toBe("")
  })
})

describe("fetch defaults and request boundaries", () => {
  it("merges nested defaults by name and snapshots mutable inputs", async () => {
    const headers = new Headers({ "Authorization": "token", "X-Label": "base" })
    const searchParams = new URLSearchParams("lang=zh&tag=a&tag=b&hidden=yes")
    const seen: Request[] = []
    const base = createFetch({ headers, searchParams, fetch: async (request) => {
      seen.push(request as Request)
      return new Response("ok")
    } })
    const extended = base.extend({
      headers: { "x-Label": "derived", "X-Scope": "test" },
      searchParams: { hidden: null, page: 2 },
    })
    headers.set("Authorization", "mutated")
    searchParams.set("lang", "changed")
    const url = new URL("https://example.test/x?signature=a%20b~&tag=old&hidden=first")
    await extended(url, {
      headers: { "authorization": null, "x-scope": undefined },
      searchParams: { tag: ["中", "last"], page: undefined, ok: false, offset: 0 },
    }).text()
    await base(url).text()
    expect(seen[0]?.headers.get("authorization")).toBeNull()
    expect(seen[0]?.headers.get("x-label")).toBe("derived")
    expect(seen[0]?.headers.get("x-scope")).toBe("test")
    expect(seen[0]?.url).toBe("https://example.test/x?signature=a%20b~&lang=zh&page=2&tag=%E4%B8%AD&tag=last&ok=false&offset=0")
    expect(seen[1]?.headers.get("authorization")).toBe("token")
    expect(seen[1]?.headers.get("x-label")).toBe("base")
    expect(seen[1]?.url).toBe("https://example.test/x?signature=a%20b~&lang=zh&tag=a&tag=b&hidden=yes")
    expect(url.searchParams.get("tag")).toBe("old")
  })

  it("preserves Request body, method and signals when overriding a subset of fields", async () => {
    const controller = new AbortController()
    const request = new Request("https://example.test/upload", {
      method: "POST",
      headers: { "x-label": "request", "x-mode": "request" },
      body: "content",
      signal: controller.signal,
    })
    const send = vi.fn(async (value: RequestInfo | URL) => {
      const sent = value as Request
      expect(sent.method).toBe("POST")
      expect(sent.headers.get("x-label")).toBe("request")
      expect(sent.headers.get("x-mode")).toBe("call")
      expect(sent.url).toBe("https://example.test/upload?q=1&q=2")
      expect(await sent.text()).toBe("content")
      return new Response("ok")
    })
    const fetch = createFetch({ headers: { "x-label": "default" }, fetch: send })
    await fetch(request, { headers: { "x-mode": "call" }, searchParams: [["q", "1"], ["q", "2"]] }).text()
    controller.abort()
    await expect(fetch(request)).rejects.toBe(controller.signal.reason)
    expect(send).toHaveBeenCalledOnce()
  })

  it("rejects invalid options through the chain and never sends them", async () => {
    const send = vi.fn(async () => new Response())
    const fetch = createFetch({ fetch: send })
    for (const options of [
      { retry: 64 },
      { retry: -1 },
      { retry: 1.5 },
      { timeout: 0 },
      { timeout: Number.NaN },
      { body: "bad", json: {} },
      { json: Symbol("invalid") },
      { headers: { "bad header": "bad" } },
    ]) {
      await expect(fetch("https://example.test", { method: "POST", ...options }).json()).rejects.toBeInstanceOf(Error)
    }
    expect(send).not.toHaveBeenCalled()
  })

  it("replaces a default body without carrying JSON headers into the next request", async () => {
    const send = vi.fn(async (_input: RequestInfo | URL) => new Response("ok"))
    const fetch = createFetch({ fetch: send, method: "POST", json: { original: true } })
    await fetch("https://example.test", { body: "plain" }).text()
    await fetch("https://example.test", { json: null }).text()
    const [first, second] = send.mock.calls.map(([request]) => request as Request)
    expect(await first!.text()).toBe("plain")
    expect(first!.headers.get("content-type")).not.toBe("application/json")
    expect(await second!.text()).toBe("null")
    expect(second!.headers.get("content-type")).toBe("application/json")
  })
})
