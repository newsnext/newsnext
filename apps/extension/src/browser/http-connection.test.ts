import { afterEach, expect, it, vi } from "vitest"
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
