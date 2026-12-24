import { afterEach, expect, it, vi } from "bun:test"
import { normalizeBackend } from "./backend"
import { connectDaemonEvents, daemonCall, daemonEvents, daemonWidget, getDaemonDeepLinkScheme, setDaemonBackend, setDaemonDeepLinkScheme } from "./daemon"

afterEach(() => {
  setDaemonBackend("")
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

it("uses the selected HTTP backend for application and SDK calls", async () => {
  const fetch = vi.fn(async () => Response.json({ result: { value: 42 } }))
  vi.stubGlobal("fetch", fetch)
  setDaemonBackend("http://127.0.0.1:7332")
  expect(await daemonCall("app.state")).toEqual({ value: 42 })
  await daemonWidget({ method: "actions.list" })
  expect(fetch.mock.calls).toMatchObject([
    ["http://127.0.0.1:7332/api/rpc", { method: "POST", body: JSON.stringify({ method: "app.state", params: {} }) }],
    ["http://127.0.0.1:7332/api/widget", { method: "POST", body: JSON.stringify({ method: "actions.list" }) }],
  ])
  const headers = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Headers
  expect(headers.get("Authorization")).toBeNull()
})

it("prioritizes startup and visible snapshots over background refreshes", async () => {
  const priorities: (RequestPriority | undefined)[] = []
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    priorities.push(init.priority)
    return Response.json({ result: {} })
  })
  await daemonCall("app.info")
  await daemonCall("app.state")
  await daemonCall("app.action", { name: "liveCard.readSnapshot" })
  await daemonCall("app.action", { name: "liveCard.load" })
  await daemonCall("app.action", { name: "liveWidget.readSnapshot" })
  await daemonCall("app.action", { name: "liveWidget.load" })
  expect(priorities).toEqual(["high", "high", "high", "auto", "high", "auto"])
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
  const connected = (event: Event) => events.push((event as CustomEvent<{ initial: boolean }>).detail.initial ? "initial" : "connected")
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
    expect(events).toEqual(["initial"])
    streams[0]!.enqueue(new TextEncoder().encode("data: {\"name\":\"test.updated\",\"payload\":{\"title\":\"first\"}}\n\n"))
    streams[0]!.close()
    await vi.advanceTimersByTimeAsync(0)
    expect(events).toEqual(["initial", "first", "disconnected"])
    await vi.advanceTimersByTimeAsync(2000)
    streams[1]!.enqueue(new TextEncoder().encode("data: {\"name\":\"test.updated\",\"payload\":{\"title\":\"second\"}}\n\n"))
    await vi.advanceTimersByTimeAsync(0)
    expect(events).toEqual(["initial", "first", "disconnected", "connected", "second"])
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

it("scopes card echoes to the current stream and decodes event boundaries across chunks", async () => {
  vi.useFakeTimers()
  const page = new EventTarget()
  vi.stubGlobal("window", page)
  const streams: ReadableStreamDefaultController<Uint8Array>[] = []
  const sent: (string | null)[] = []
  const header = "X-NewsNext-Stream"
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url !== "/api/events") {
      sent.push(new Headers(init.headers).get(header))
      return Response.json({ result: {} })
    }
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        streams.push(controller)
        init.signal?.addEventListener("abort", () => controller.error(init.signal?.reason), { once: true })
      },
    })
    return new Response(body, { headers: { [header]: String(streams.length).padStart(16, "0") } })
  })
  const load = () => daemonCall("app.action", { name: "liveCard.load", input: { cardId: "card" } })
  const events: string[] = []
  const receive = (event: Event) => events.push((event as CustomEvent<string>).detail)
  daemonEvents.addEventListener("test.chunk", receive)
  try {
    await load()
    connectDaemonEvents()
    await vi.advanceTimersByTimeAsync(0)
    await load()
    await daemonCall("app.action", { name: "liveCard.readSnapshot", input: { cardId: "card" } })
    const event = (payload: string) => `data: ${JSON.stringify({ name: "test.chunk", payload })}\n\n`
    const first = new TextEncoder().encode(event("消息"))
    for (const byte of first.subarray(0, first.length - 1))
      streams[0]!.enqueue(Uint8Array.of(byte))
    streams[0]!.enqueue(new TextEncoder().encode(`\n: heartbeat\n\n${event("next")}`))
    streams[0]!.close()
    await vi.advanceTimersByTimeAsync(0)
    expect(events).toEqual(["消息", "next"])
    await load()
    await vi.advanceTimersByTimeAsync(2000)
    await load()
    page.dispatchEvent(new Event("pagehide"))
    await load()
    expect(sent).toEqual([null, "0000000000000001", null, null, "0000000000000002", null])
  } finally {
    page.dispatchEvent(new Event("pagehide"))
    daemonEvents.removeEventListener("test.chunk", receive)
  }
})

it("reconnects a stalled SSE response and extends its lifetime when a heartbeat arrives", async () => {
  vi.useFakeTimers()
  const page = new EventTarget()
  vi.stubGlobal("window", page)
  const streams: ReadableStreamDefaultController<Uint8Array>[] = []
  const fetch = vi.fn(async (_path: unknown, init: RequestInit) => new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      streams.push(controller)
      init.signal?.addEventListener("abort", () => controller.error(init.signal?.reason), { once: true })
    },
  })))
  vi.stubGlobal("fetch", fetch)
  const disconnected = vi.fn()
  const reconnected = vi.fn()
  daemonEvents.addEventListener("disconnected", disconnected)
  daemonEvents.addEventListener("reconnected", reconnected)
  try {
    connectDaemonEvents()
    await vi.advanceTimersByTimeAsync(40_000)
    streams[0]!.enqueue(new TextEncoder().encode(": heartbeat\n\n"))
    await vi.advanceTimersByTimeAsync(59_999)
    expect(disconnected).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(disconnected).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(2000)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(reconnected).toHaveBeenCalledTimes(2)
  } finally {
    page.dispatchEvent(new Event("pagehide"))
    daemonEvents.removeEventListener("disconnected", disconnected)
    daemonEvents.removeEventListener("reconnected", reconnected)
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
  await daemonCall("app.info")
  expect(fetch.mock.calls[0]).toMatchObject(["http://127.0.0.1:7332/api/rpc", { credentials: "omit" }])
  setDaemonBackend("http://192.168.1.10:7332")
  await daemonCall("app.info")
  const headers = (fetch.mock.calls[1] as unknown as [string, RequestInit])[1].headers as Headers
  expect(headers.get("Authorization")).toBeNull()
})

it.each(["web", "hosted"])("reconnects %s clients after a Web port change", async (kind) => {
  const reload = vi.fn()
  const replace = vi.fn()
  const page = new EventTarget()
  vi.stubGlobal("window", page)
  vi.stubGlobal("location", {
    protocol: kind === "hosted" ? "https:" : "http:",
    hostname: kind === "hosted" ? "web.newsnext.app" : "localhost",
    pathname: "/board/example",
    origin: kind === "hosted" ? "https://web.newsnext.app" : "http://localhost:7332",
    href: "http://localhost:7332/board/example",
    reload,
    replace,
  })
  const setItem = vi.fn()
  vi.stubGlobal("localStorage", { setItem })
  vi.useFakeTimers()
  const fetch = vi.fn(async (_path: unknown, init: RequestInit) => new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      init.signal?.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")), { once: true })
      controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ name: "daemon.webServerChanged", payload: { port: 7444 } })}\n\n`))
    },
  })))
  vi.stubGlobal("fetch", fetch)
  setDaemonBackend(kind === "web" ? "" : "http://localhost:7332")
  connectDaemonEvents()
  await vi.advanceTimersByTimeAsync(0)
  if (kind === "web") {
    expect(replace).toHaveBeenCalledWith("http://localhost:7444/board/example")
    expect(setItem).not.toHaveBeenCalled()
  } else {
    expect(reload).toHaveBeenCalledOnce()
    expect(setItem).toHaveBeenCalledWith("newsnext-backend", "http://localhost:7444")
  }
  page.dispatchEvent(new Event("pagehide"))
})

it("keeps the App deep-link identity scoped to the selected daemon", () => {
  for (const scheme of ["newsnext", "newsnext-dev"] as const) {
    setDaemonDeepLinkScheme(scheme)
    expect(getDaemonDeepLinkScheme()).toBe(scheme)
  }
  for (const invalid of [undefined, "javascript", "https", "newsnext://other"])
    expect(() => setDaemonDeepLinkScheme(invalid)).toThrow("Invalid NewsNext app scheme")
  setDaemonBackend("http://192.168.1.2:7332")
  expect(() => getDaemonDeepLinkScheme()).toThrow("NewsNext app identity is unavailable")
})
