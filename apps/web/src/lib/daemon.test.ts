import { afterEach, expect, it, vi } from "vitest"
import { connectDaemonEvents, daemonCall, daemonEvents, daemonFetch, daemonInsight, daemonSessionKey, normalizeBackend, setDaemonBackend, setDaemonToken, setDaemonTransport } from "./daemon"

afterEach(() => {
  setDaemonBackend("")
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it("uses desktop RPC for application and SDK calls and events while keeping HTTP resource access", async () => {
  const page = new EventTarget()
  vi.stubGlobal("window", page)
  const fetch = vi.fn(async () => new Response("{}"))
  vi.stubGlobal("fetch", fetch)
  const request = vi.fn(async () => ({ value: 42 }))
  const unsubscribe = vi.fn()
  const subscribe = vi.fn(() => unsubscribe)
  setDaemonBackend("http://127.0.0.1:7332")
  setDaemonTransport({ request, subscribe })
  expect(await daemonCall("app.state")).toEqual({ value: 42 })
  await daemonInsight({ method: "actions.list" })
  expect(request.mock.calls).toMatchObject([
    [{ type: "call", method: "app.state" }, undefined],
    [{ type: "insight", input: { method: "actions.list" } }, undefined],
  ])
  connectDaemonEvents()
  connectDaemonEvents()
  expect(subscribe).toHaveBeenCalledTimes(1)
  expect(fetch).not.toHaveBeenCalled()
  await daemonFetch("/api/image")
  expect(fetch).toHaveBeenCalledTimes(1)
  page.dispatchEvent(new Event("pagehide"))
  expect(unsubscribe).toHaveBeenCalledTimes(1)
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

it.each(["desktop", "web", "hosted", "popup"])("reconnects %s clients after a Web port change", (kind) => {
  const reload = vi.fn()
  const replace = vi.fn()
  const postMessage = vi.fn()
  const page = new EventTarget()
  Object.assign(page, { parent: kind === "popup" ? { postMessage } : page })
  vi.stubGlobal("window", page)
  vi.stubGlobal("location", {
    protocol: kind === "desktop" ? "views:" : "http:",
    hostname: kind === "desktop" ? "web" : kind === "hosted" ? "web.newsnext.app" : "127.0.0.1",
    pathname: kind === "popup" ? "/radar.html" : "/board/example",
    origin: kind === "hosted" ? "https://web.newsnext.app" : "http://127.0.0.1:7332",
    href: "http://127.0.0.1:7332/board/example",
    reload,
    replace,
  })
  const setItem = vi.fn()
  vi.stubGlobal("localStorage", { getItem: () => "http://127.0.0.1:7332", setItem })
  let receive: ((event: { name: string, payload: unknown }) => void) | undefined
  setDaemonBackend("http://127.0.0.1:7332")
  setDaemonTransport({ request: async () => ({}), subscribe: (listener) => {
    receive = listener
    return () => {}
  } })
  connectDaemonEvents()
  receive!({ name: "app.webServerChanged", payload: { port: 7444 } })
  if (kind === "desktop" || kind === "hosted") expect(reload).toHaveBeenCalledOnce()
  if (kind === "web") expect(replace).toHaveBeenCalledWith("http://127.0.0.1:7444/board/example")
  if (kind === "hosted" || kind === "web") expect(setItem).toHaveBeenCalledWith("newsnext-backend", "http://127.0.0.1:7444")
  if (kind === "popup") expect(postMessage).toHaveBeenCalledWith({ type: "newsnext.popup.reconnect" }, "*")
  page.dispatchEvent(new Event("pagehide"))
})
