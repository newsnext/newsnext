import { afterEach, expect, it, vi } from "vitest"
import { createHttpFetch } from "./http-fetch"

afterEach(() => vi.unstubAllGlobals())
it("streams binary responses and keeps request bodies out of SDK JSON", async () => {
  let command: object | undefined
  const adapter = createHttpFetch(async function* (request) {
    command = request
    yield { url: "http://127.0.0.1:1234/api/fetch", token: "scoped" }
  })
  const upstream = new ReadableStream<Uint8Array>({ start(controller) {
    controller.enqueue(new Uint8Array([0, 255, 128]))
    controller.close()
  } })
  const local = vi.fn(async (_url, init: RequestInit) => {
    expect(new Uint8Array(init.body as ArrayBuffer)).toEqual(new TextEncoder().encode("新闻"))
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer scoped")
    return new Response(upstream, { headers: { "x-newsnext-response": "1", "x-newsnext-url": encodeURIComponent("https://example.test/final"), "content-type": "application/octet-stream" } })
  })
  vi.stubGlobal("fetch", local)
  const response = await adapter("https://example.test/items", { method: "POST", body: "新闻" })
  expect(command).toMatchObject({ method: "actions.execute", name: "developer.connectFetch", input: { method: "POST" } })
  expect(Reflect.get(command!, "input")).not.toHaveProperty("body")
  expect(response.url).toBe("https://example.test/final")
  expect(response.redirected).toBe(true)
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([0, 255, 128]))
})
it("rejects untrusted transport addresses and extra responses", async () => {
  const network = vi.fn()
  vi.stubGlobal("fetch", network)
  for (const url of ["https://evil.test/api/fetch", "http://127.0.0.1:1234/api/fetch?token=bad", "http://user@127.0.0.1/api/fetch"]) {
    const adapter = createHttpFetch(async function* () {
      yield { url, token: "secret" }
    })
    await expect(adapter("https://example.test")).rejects.toThrow("Invalid HTTP transport address")
  }
  const adapter = createHttpFetch(async function* () {
    yield {}
    yield {}
  })
  await expect(adapter("https://example.test")).rejects.toThrow("Expected one HTTP connection")
  expect(network).not.toHaveBeenCalled()
})
