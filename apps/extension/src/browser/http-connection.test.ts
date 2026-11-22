import { afterEach, expect, it, vi } from "bun:test"
import { BrowserHttpConnection } from "./http-connection"

afterEach(() => vi.unstubAllGlobals())
it("uploads raw bounded chunks sequentially and cancels upstream readers", async () => {
  const ack = Promise.withResolvers<Response>()
  const chunks: Uint8Array[] = []
  const cancel = vi.fn()
  const bytes = new Uint8Array([0, 255, 128, 1, 2, 3])
  const request = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith("/session")) return Response.json({ token: "credential", chunkBytes: 3 })
    if (url.endsWith("/events")) {
      return new Response(new ReadableStream({ start(controller) {
        controller.enqueue(new TextEncoder().encode("data: {\"type\":\"ready\",\"appIconColor\":\"red\"}\n\n"))
        init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason), { once: true })
      }, cancel }), { headers: { "content-type": "text/event-stream" } })
    }
    if (url === "https://example.test/items") {
      return new Response(new ReadableStream({ start(controller) {
        controller.enqueue(bytes)
        init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason), { once: true })
      }, cancel }))
    }
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer credential")
    if (url.endsWith("/body")) {
      chunks.push(new Uint8Array(init?.body as Uint8Array))
      if (chunks.length === 1) return ack.promise
    }
    return new Response(null, { status: 204 })
  })
  vi.stubGlobal("fetch", request)
  vi.stubGlobal("btoa", () => {
    throw new Error("Unexpected base64")
  })
  const connection = new BrowserHttpConnection("http://127.0.0.1:1234")
  await connection.start("ticket", () => {}, () => {})
  const controller = new AbortController()
  const pending = connection.fetch("request", { url: "https://example.test/items", method: "GET", credentials: "include", redirect: "follow" }, controller.signal)
  await vi.waitFor(() => expect(chunks).toHaveLength(1))
  expect(chunks[0]).toEqual(bytes.slice(0, 3))
  ack.resolve(new Response(null, { status: 204 }))
  await vi.waitFor(() => expect(chunks).toHaveLength(2))
  expect(chunks[1]).toEqual(bytes.slice(3))
  // Abort cancels the actual browser fetch, not merely the next local upload.
  controller.abort()
  const website = request.mock.calls.find(([url]) => String(url) === "https://example.test/items")
  expect(website?.[1]?.signal?.aborted).toBe(true)
  await expect(pending).rejects.toMatchObject({ name: "AbortError" })
  connection.close()
})
it("rejects non-local bootstrap addresses", () => {
  for (const url of ["https://127.0.0.1", "http://evil.test", "http://user@127.0.0.1", "http://127.0.0.1/?ticket=x"]) expect(() => new BrowserHttpConnection(url)).toThrow("loopback")
})

function openBrowserSession(stall: "session" | "events" | "stream" = "stream") {
  const opened = Promise.withResolvers<ReadableStreamDefaultController<Uint8Array>>()
  const fetch = vi.fn(async (url: string, { signal }: { signal: AbortSignal }) => {
    if (url.endsWith(`/${stall}`)) {
      return new Promise<Response>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }))
    }
    if (url.endsWith("/session")) return Response.json({ token: "credential", chunkBytes: 256 })
    return new Response(new ReadableStream<Uint8Array>({ start(controller) {
      opened.resolve(controller)
      signal.addEventListener("abort", () => controller.error(signal.reason), { once: true })
    } }))
  })
  vi.stubGlobal("fetch", fetch)
  const connection = new BrowserHttpConnection("http://127.0.0.1:1234")
  const disconnected = vi.fn()
  const ready = connection.start("ticket", vi.fn(), disconnected)
  const send = async (type: "ready" | "heartbeat") => {
    const controller = await opened.promise
    controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ type })}\n\n`))
    await vi.advanceTimersByTimeAsync(0)
  }
  return { connection, ready, send, disconnected }
}

it.each(["session", "events", "stream"] as const)("bounds the handshake when %s stalls before ready", async (stall) => {
  vi.useFakeTimers()
  try {
    const { ready, send, disconnected } = openBrowserSession(stall)
    const failed = expect(ready).rejects.toThrow("Browser connection timed out")
    if (stall === "stream") await send("heartbeat")
    await vi.advanceTimersByTimeAsync(30_000)
    await failed
    expect(disconnected).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it("keeps a live command stream through heartbeats and reports a silent stream once", async () => {
  vi.useFakeTimers()
  try {
    const { ready, send, disconnected } = openBrowserSession()
    await send("ready")
    await ready
    for (let beat = 0; beat < 4; beat++) {
      await vi.advanceTimersByTimeAsync(15_000)
      await send("heartbeat")
    }
    await vi.advanceTimersByTimeAsync(44_999)
    expect(disconnected).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(disconnected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: "Browser command stream timed out" }))
  } finally {
    vi.useRealTimers()
  }
})

it("does not reconnect an intentionally closed command stream", async () => {
  vi.useFakeTimers()
  try {
    const { connection, ready, send, disconnected } = openBrowserSession()
    await send("ready")
    await ready
    connection.close()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(disconnected).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})
