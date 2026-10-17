import { afterEach, expect, it, vi } from "vitest"
import { connectDaemonEvents, daemonEvents, daemonFetch, daemonSessionKey, normalizeBackend, setDaemonBackend, setDaemonToken } from "./daemon"

afterEach(() => {
  setDaemonBackend("")
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it("reports SSE loss, resumes after reconnect or page restoration, and pauses on page exit", async () => {
  vi.useFakeTimers()
  const page = new EventTarget()
  vi.stubGlobal("window", page)
  const streams: ReadableStreamDefaultController<Uint8Array>[] = []
  const fetch = vi.fn(async (_path: unknown, init: RequestInit) => new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      streams.push(controller)
      init.signal?.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")), { once: true })
    },
  })))
  vi.stubGlobal("fetch", fetch)
  const events: string[] = []
  const connected = () => events.push("connected")
  const disconnected = () => events.push("disconnected")
  const updated = (event: Event) => events.push((event as CustomEvent<{ title: string }>).detail.title)
  daemonEvents.addEventListener("reconnected", connected)
  daemonEvents.addEventListener("disconnected", disconnected)
  daemonEvents.addEventListener("test.updated", updated)
  try {
    connectDaemonEvents()
    connectDaemonEvents()
    await vi.advanceTimersByTimeAsync(0)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(events).toEqual(["connected"])
    streams[0]!.enqueue(new TextEncoder().encode("data: {\"name\":\"test.updated\",\"payload\":{\"title\":\"first\"}}\n\n"))
    streams[0]!.close()
    await vi.advanceTimersByTimeAsync(0)
    expect(events).toEqual(["connected", "first", "disconnected"])
    await vi.advanceTimersByTimeAsync(2000)
    streams[1]!.enqueue(new TextEncoder().encode("data: {\"name\":\"test.updated\",\"payload\":{\"title\":\"second\"}}\n\n"))
    await vi.advanceTimersByTimeAsync(0)
    expect(events).toEqual(["connected", "first", "disconnected", "connected", "second"])
    page.dispatchEvent(new Event("pagehide"))
    await vi.advanceTimersByTimeAsync(5000)
    expect(fetch).toHaveBeenCalledTimes(2)
    page.dispatchEvent(new Event("pageshow"))
    await vi.advanceTimersByTimeAsync(0)
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(events.at(-1)).toBe("connected")
  } finally {
    page.dispatchEvent(new Event("pagehide"))
    daemonEvents.removeEventListener("reconnected", connected)
    daemonEvents.removeEventListener("disconnected", disconnected)
    daemonEvents.removeEventListener("test.updated", updated)
  }
})

it("validates backend origins and keeps credentials scoped to the selected daemon", async () => {
  expect(normalizeBackend(" http://192.168.1.10:7332/ ")).toBe("http://192.168.1.10:7332")
  expect(normalizeBackend("https://example.com")).toBe("https://example.com")
  for (const value of ["file:///tmp", "https://user:pass@example.com", "http://localhost:7332/api", "http://localhost:7332?x=1", "http://localhost:7332#x"]) {
    expect(() => normalizeBackend(value)).toThrow()
  }
  const fetch = vi.fn(async () => new Response("{}"))
  vi.stubGlobal("fetch", fetch)
  setDaemonBackend("http://127.0.0.1:7332")
  setDaemonToken("first-session")
  expect(daemonSessionKey()).toBe("newsnext-session:http://127.0.0.1:7332")
  await daemonFetch("/api/auth")
  expect(fetch.mock.calls[0]).toMatchObject(["http://127.0.0.1:7332/api/auth", { credentials: "omit" }])
  setDaemonBackend("http://192.168.1.10:7332")
  expect(daemonSessionKey()).toBe("newsnext-session:http://192.168.1.10:7332")
  await daemonFetch("/api/auth")
  const headers = (fetch.mock.calls[1] as unknown as [string, RequestInit])[1].headers as Headers
  expect(headers.get("Authorization")).toBeNull()
})
