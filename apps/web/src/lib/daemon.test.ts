import { afterEach, expect, it, vi } from "vitest"
import { connectDaemonEvents, daemonEvents } from "./daemon"

afterEach(() => {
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
