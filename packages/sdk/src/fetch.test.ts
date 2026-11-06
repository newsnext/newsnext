import type { Input } from "ky"
import type { FetchRequest, FetchResponse } from "./models/developer"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createFetch, HTTPError, TimeoutError } from "./fetch"
import { createClientWithTransport } from "./runtime"

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("createFetch", () => {
  it("combines the execution signal with a request signal", async () => {
    let fetchSignal: AbortSignal | undefined
    const fetchMock = vi.fn((input: Input, init?: RequestInit) => {
      fetchSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined) ?? undefined
      return new Promise<Response>((_resolve, reject) => {
        fetchSignal?.addEventListener("abort", () => reject(fetchSignal?.reason), { once: true })
      })
    })
    vi.stubGlobal("fetch", fetchMock)

    const execution = new AbortController()
    const request = new AbortController()
    const response = createFetch({ signal: execution.signal }).get("https://signals.example/items", {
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
    const browserFetch = vi.fn(async (_input: Input) => new Response("{}", {
      headers: { "content-type": "application/json" },
    }))
    const nativeFetch = vi.fn()
    vi.stubGlobal("fetch", nativeFetch)

    await createFetch({ fetch: browserFetch })
      .get("https://validation.example/items", {
        searchParams: { q: "news" },
      })
      .json()

    expect(browserFetch).toHaveBeenCalledOnce()
    expect(browserFetch.mock.calls[0]?.[0]).toHaveProperty("url", "https://validation.example/items?q=news")
    expect(nativeFetch).not.toHaveBeenCalled()
  })
})

function browserClient(send: (request: FetchRequest, signal: AbortSignal) => Promise<FetchResponse>) {
  return createClientWithTransport(async function* (request, options) {
    const command = request as { method: string, name: string, input: FetchRequest }
    expect(command.method).toBe("actions.execute")
    expect(command.name).toBe("developer.fetch")
    yield await send(command.input, options.signal!)
  })
}

function reply(body: string, options: Partial<FetchResponse> = {}): FetchResponse {
  return {
    body: btoa(body),
    url: "https://example.test/items",
    headers: [["content-type", "application/json"]],
    status: 200,
    statusText: "OK",
    ...options,
  }
}

describe("client.fetch", () => {
  it("normalizes ky options before sending one browser request", async () => {
    const send = vi.fn(async (_request: FetchRequest) => reply("{\"title\":\"News\"}"))
    const client = browserClient(send)

    await expect(client.fetch.get("https://example.test/items", {
      searchParams: { page: 2 },
      headers: { "X-NewsNext-Test": "yes" },
    }).json()).resolves.toEqual({ title: "News" })
    expect(send).toHaveBeenCalledOnce()
    const request = send.mock.calls[0]![0]
    expect(request).toMatchObject({ url: "https://example.test/items?page=2", method: "GET", credentials: "include" })
    expect(request.headers).toContainEqual(["x-newsnext-test", "yes"])
    expect(request).not.toHaveProperty("searchParams")
    expect(request).not.toHaveProperty("retry")
  })

  it("preserves JSON request bytes and binary response bytes", async () => {
    const send = vi.fn(async (_request: FetchRequest) => reply("\x00\xFF\x80", { headers: [] }))
    const client = browserClient(send)
    const response = await client.fetch.post("https://example.test/items", { json: { title: "新闻" } })
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([0, 255, 128]))
    const request = send.mock.calls[0]?.[0]
    expect(new TextDecoder().decode(Uint8Array.from(atob(request!.body!), character => character.charCodeAt(0)))).toBe("{\"title\":\"新闻\"}")
    expect(request?.headers).toContainEqual(["content-type", "application/json"])
    expect(request?.method).toBe("POST")
  })

  it("retries in ky and exposes HTTP errors through the Response", async () => {
    let attempts = 0
    const client = browserClient(async () => {
      attempts++
      return reply("{\"error\":\"busy\"}", { status: 503, statusText: "Unavailable", headers: [["retry-after", "0"]] })
    })
    await expect(client.fetch.get("https://example.test/items", { retry: 1 })).rejects.toBeInstanceOf(HTTPError)
    expect(attempts).toBe(2)
    const response = await client.fetch.get("https://example.test/items", { retry: 0, throwHttpErrors: false })
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: "busy" })
  })

  it("forwards request cancellation and HTTP timeout to the browser transport", async () => {
    const signals: AbortSignal[] = []
    const client = browserClient(async (_request, signal) => {
      signals.push(signal)
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true })
      })
    })
    const controller = new AbortController()
    const aborted = client.fetch("https://example.test/items", { signal: controller.signal, retry: 0 })
    const rejection = expect(aborted).rejects.toMatchObject({ name: "AbortError" })
    await vi.waitFor(() => expect(signals).toHaveLength(1))
    controller.abort()
    await rejection
    expect(signals[0]?.aborted).toBe(true)

    await expect(client.fetch("https://example.test/items", { timeout: 20, retry: 0 })).rejects.toBeInstanceOf(TimeoutError)
    expect(signals[1]?.aborted).toBe(true)
  })

  it("allows replacing browser fetch with native fetch", async () => {
    const browser = vi.fn(async () => reply("{}"))
    const native = vi.fn(async () => new Response("{\"native\":true}"))
    const fetch = browserClient(browser).fetch.extend({ fetch: native })
    await expect(fetch.get("https://example.test/items").json()).resolves.toEqual({ native: true })
    expect(native).toHaveBeenCalledOnce()
    expect(browser).not.toHaveBeenCalled()
  })

  it("returns bodyless Responses for HEAD and 204", async () => {
    const client = browserClient(async () => reply("", { status: 204, statusText: "No Content" }))
    const response = await client.fetch.head("https://example.test/items")
    expect(response.body).toBeNull()
    expect(await response.text()).toBe("")
  })
})
