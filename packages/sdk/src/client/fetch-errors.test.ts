import { describe, expect, it } from "bun:test"
import { isHTTPError, isTimeoutError, readHTTPError, TimeoutError } from "./fetch-errors"

const request = new Request("https://example.test/private-path?token=private-token", {
  method: "POST",
  headers: { Authorization: "private-key" },
})

describe("HTTP errors", () => {
  it("keeps a readable response and parsed data without logging credentials", async () => {
    const original = new Response("{\"error\":\"private-detail\"}", {
      status: 401,
      statusText: "Unauthorized",
      headers: { "Content-Type": "application/problem+JSON; charset=utf-8", "X-Trace": "trace" },
    })
    Object.defineProperties(original, {
      url: { value: "https://other.example.test/auth?signature=private-value" },
      redirected: { value: true },
      type: { value: "cors" },
    })
    const error = await readHTTPError(request, original)
    expect(isHTTPError(error)).toBe(true)
    expect(error.request).toBe(request)
    expect(error.message).toInclude("POST https://example.test")
    expect(error.message + JSON.stringify(error)).not.toInclude("private")
    expect(original.bodyUsed).toBe(true)
    expect(original.body?.locked).toBe(false)
    expect(error.response).toMatchObject({ status: 401, statusText: "Unauthorized", redirected: true, type: "cors", url: original.url })
    expect(error.response.headers.get("x-trace")).toBe("trace")
    expect(error.truncated).toBe(false)
    expect(error.data).toEqual({ error: "private-detail" })
    expect(await error.response.json()).toEqual(error.data)
  })

  it("distinguishes JSON, malformed JSON, plain text, binary, and empty bodies", async () => {
    const data = async (body: string | null, type: string) => {
      const response = new Response(body, { status: 500, headers: { "Content-Type": type } })
      return (await readHTTPError(request, response)).data
    }
    expect(await data("null", "application/json")).toBeNull()
    expect(await data("{oops", "application/json")).toBe("{oops")
    expect(await data("false", "text/plain")).toBe("false")
    expect(await data("出错", "text/plain")).toBe("出错")
    expect(await data("", "text/plain")).toBeUndefined()
    expect(await data(null, "application/json")).toBeUndefined()
    const bytes = new Uint8Array([255, 0, 1])
    const binary = await readHTTPError(request, new Response(bytes, { status: 500, headers: { "Content-Type": "application/octet-stream" } }))
    expect(binary.data).toEqual(bytes)
    expect(new Uint8Array(await binary.response.arrayBuffer())).toEqual(bytes)
  })

  it("accepts exactly 64 KiB and discards a larger response even when its prefix is valid JSON", async () => {
    const prefix = new TextEncoder().encode("true".padEnd(64 * 1024))
    const init = { status: 400, headers: { "Content-Type": "application/json" } }
    const exact = await readHTTPError(request, new Response(prefix, init))
    expect(exact.data).toBe(true)
    expect(exact.truncated).toBe(false)

    let cancelled = false
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(prefix)
        controller.enqueue(new Uint8Array([33]))
      },
      cancel() {
        cancelled = true
      },
    })
    const error = await readHTTPError(request, new Response(body, init))
    expect(cancelled).toBe(true)
    expect(body.locked).toBe(false)
    expect(error.truncated).toBe(true)
    expect(error.data).toBeUndefined()
    expect(error.response.body).toBeNull()
  })

  it("drops oversized first chunks without keeping a prefix", async () => {
    const response = new Response(new Uint8Array(1024 * 1024), { status: 500 })
    const error = await readHTTPError(request, response)
    expect(error.truncated).toBe(true)
    expect(error.data).toBeUndefined()
    expect(response.body?.locked).toBe(false)
  })

  it("maps a host body deadline to a timeout with the original request", async () => {
    const body = new ReadableStream({ pull(controller) {
      controller.error(new TypeError("failed to read", { cause: { code: "ETIMEDOUT" } }))
    } })
    await expect(readHTTPError(request, new Response(body, { status: 500 }))).rejects.toMatchObject({ name: "TimeoutError", request })
    expect(body.locked).toBe(false)
  })

  it("retains the status if reading the body fails", async () => {
    const body = new ReadableStream({ pull(controller) {
      controller.error(new Error("disconnected"))
    } })
    const error = await readHTTPError(request, new Response(body, { status: 502 }))
    expect(error.response.status).toBe(502)
    expect(error.data).toBeUndefined()
    expect(error.truncated).toBe(false)
    expect(body.locked).toBe(false)
  })

  it("interrupts a pending read without waiting for a stuck cancellation handler", async () => {
    const abort = new AbortController()
    const reason = new Error("cancelled")
    let cancelled = false
    const body = new ReadableStream({
      cancel() {
        cancelled = true
        return new Promise<void>(() => {})
      },
    })
    const pending = readHTTPError(new Request(request.url, { signal: abort.signal }), new Response(body, { status: 500 }))
    abort.abort(reason)
    await expect(pending).rejects.toBe(reason)
    expect(cancelled).toBe(true)
    expect(body.locked).toBe(false)
  })

  it("protects the timeout request context", () => {
    const timeout = new TimeoutError(request)
    expect(isTimeoutError(timeout)).toBe(true)
    expect(timeout.request).toBe(request)
    expect(timeout.message).toInclude("POST https://example.test")
    expect(timeout.message + JSON.stringify(timeout)).not.toInclude("private")
  })
})
