import type { CardSocketInput } from "@newsnext/internal-contracts/rpc"
import { MAX_CARD_IDS, MAX_PENDING_WEB_CALLS, MAX_READ_ITEM_BATCH, MAX_WEB_INPUT_BYTES } from "@newsnext/internal-contracts/web-limits"
import { afterEach, beforeEach, expect, it, vi } from "bun:test"
import { actions } from "./actions"
import { setObservedCards } from "./card-socket"
import { connectDaemonEvents, daemonCall, daemonEvents, disconnectDaemonEvents, setDaemonBackend } from "./daemon"
import { socketRead, socketResult } from "./daemon-rpc"

const sockets: TestSocket[] = []
class TestSocket {
  static OPEN = 1
  readyState = TestSocket.OPEN
  sent: CardSocketInput[] = []
  onclose?: () => void
  onmessage?: (message: { data: string }) => void
  readonly url: string
  constructor(url: string) {
    this.url = url
    sockets.push(this)
  }

  send(message: string) {
    this.sent.push(JSON.parse(message) as CardSocketInput)
  }

  receive(value: unknown) {
    this.onmessage?.({ data: JSON.stringify(value) })
  }

  close() {
    this.readyState = 3
    this.onclose?.()
  }

  call(index: number) {
    const input = this.sent[index]
    if (input?.type !== "call")
      throw new Error("Expected a LiveCard call")
    return input
  }
}

const initial = { name: "state", payload: { revision: 1 } }
function openSocket(): TestSocket {
  connectDaemonEvents()
  const socket = sockets[0]!
  socket.receive(initial)
  return socket
}

const location = { origin: "http://127.0.0.1:2333" }
const http = vi.fn(async (url: string, init: RequestInit) => {
  if (url.endsWith("/api/events")) {
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(initial)}\n\n`))
        init.signal?.addEventListener("abort", () => controller.error(init.signal?.reason), { once: true })
      },
    }))
  }
  return Response.json({ result: {} })
})
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal("window", Object.assign(new EventTarget(), { location, WebSocket: TestSocket }))
  vi.stubGlobal("location", location)
  vi.stubGlobal("fetch", http)
})
afterEach(() => {
  disconnectDaemonEvents()
  setDaemonBackend("")
  setObservedCards([])
  sockets.length = 0
  http.mockClear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it("serves independent reads out of order, reuses only matching items and keeps other calls on HTTP", async () => {
  setObservedCards(["first", "second"])
  connectDaemonEvents()
  const socket = sockets[0]!
  expect(socket.url).toBe("ws://127.0.0.1:2333/api/live")
  socket.receive(initial)
  expect(socket.sent[0]).toEqual({ type: "watch", cardIds: ["first", "second"] })
  const slow = actions.liveCard.load({ cardId: "first" })
  const cached = actions.liveCard.readSnapshot({ cardId: "second" })
  const itemsHash = "a".repeat(64)
  socket.receive({ id: socket.call(2).id, itemsHash, result: { cardId: "second", content: { kind: "list", items: [{ position: 1, value: { title: ["缓存"], url: "https://example.com" } }] } } })
  const previousItems = (await cached).content!.items
  const refresh = actions.liveCard.load({ cardId: "second" }, { previousItems })
  expect(socket.call(3)).toMatchObject({ knownItems: itemsHash })
  socket.receive({ id: socket.call(3).id, itemsHash, result: { cardId: "second", content: { kind: "ranking", fetchedAt: 123 } } })
  const updated = await refresh
  expect(updated.content?.items).toBe(previousItems)
  expect(updated.content?.kind).toBe("ranking")
  expect(updated.content?.fetchedAt).toBe(123)
  const changed = actions.liveCard.load({ cardId: "second" }, { previousItems })
  socket.receive({ id: socket.call(4).id, itemsHash: "b".repeat(64), result: { cardId: "second", content: {} } })
  await expect(changed).rejects.toThrow("Missing LiveCard items")
  socket.receive({ id: socket.call(1).id, error: { message: "Login required", code: "AUTH", loginUrl: "https://example.com" } })
  await expect(slow).rejects.toMatchObject({ code: "AUTH", loginUrl: "https://example.com" })
  expect(http).not.toHaveBeenCalled()
  await daemonCall("app.markItemRead", { feedId: "feed", itemId: "one" })
  expect(http).toHaveBeenCalledOnce()
})

it("routes direct app.action reads and the Actions client through the same socket", async () => {
  const socket = openSocket()
  const input = { cardId: "one" }
  const batch = { cardIds: ["one", "two"] }
  const snapshot = daemonCall("app.action", { name: "liveCard.readSnapshot", input })
  const load = daemonCall("app.action", { name: "liveCard.load", input })
  const summaries = daemonCall("app.action", { name: "liveCard.readSummaries", input: batch })
  const sdk = actions.liveCard.readSnapshot({ cardId: "two" })
  expect(socket.sent).toMatchObject([
    { type: "call", method: "app.action", params: { name: "liveCard.readSnapshot", input } },
    { type: "call", method: "app.action", params: { name: "liveCard.load", input } },
    { type: "call", method: "app.action", params: { name: "liveCard.readSummaries", input: batch } },
    { type: "call", method: "app.action", params: { name: "liveCard.readSnapshot", input: { cardId: "two" } } },
  ])
  const results = [{ ...input, content: null }, { ...input, content: { items: [] } }, [input], { cardId: "two", content: null }]
  for (let i = results.length - 1; i >= 0; i--)
    socket.receive({ id: socket.call(i).id, result: results[i] })
  expect(await Promise.all([snapshot, load, summaries, sdk])).toEqual<typeof results>(results)
  expect(http).not.toHaveBeenCalled()
})

it("keeps actions.execute, other queries and mutations on HTTP even with a matching card ID", async () => {
  const socket = openSocket()
  const input = { cardId: "one" }
  await daemonCall("actions.execute", { name: "liveCard.load", input })
  await actions.liveCard.get(input)
  await actions.liveCard.resetMetadata(input)
  expect(socket.sent).toEqual([])
  expect(http.mock.calls.map(([, init]) => JSON.parse(String(init.body)))).toEqual([
    { method: "actions.execute", params: { name: "liveCard.load", input } },
    { method: "app.action", params: { name: "liveCard.get", input } },
    { method: "app.action", params: { name: "liveCard.resetMetadata", input } },
  ])
})

it("preserves daemon error details across transports and keeps item reuse out of HTTP bodies", async () => {
  const socket = openSocket()
  const input = { cardId: "one" }
  const params = { name: "liveCard.load", input }
  const snapshot = actions.liveCard.readSnapshot(input)
  const itemsHash = "a".repeat(64)
  socket.receive({ id: socket.call(0).id, itemsHash, result: { ...input, content: { kind: "list", items: [{ position: 1, value: { title: ["Cached"], url: "https://example.com" } }] } } })
  const options = { signal: new AbortController().signal, previousItems: (await snapshot).content!.items }
  const error = {
    code: "AUTH",
    message: "Login required",
    loginUrl: "https://example.com/login",
    diagnostics: [{
      transport: "direct",
      stage: "error",
      durationMs: 17,
      bytes: 0,
      complete: false,
      request: { method: "GET", url: "https://example.com/feed" },
    }],
  }
  const pending = daemonCall("app.action", params, options)
  expect(socket.call(1)).toMatchObject({ method: "app.action", params, knownItems: itemsHash })
  socket.receive({ id: socket.call(1).id, error })
  await expect(pending).rejects.toMatchObject(error)
  expect(http).not.toHaveBeenCalled()

  disconnectDaemonEvents()
  http.mockResolvedValueOnce(Response.json({ error }, { status: 403 }))
  await expect(actions.liveCard.load(input, options)).rejects.toMatchObject(error)
  expect(http).toHaveBeenCalledOnce()
  const [url, init] = http.mock.calls[0]!
  expect(url).toBe("/api/rpc")
  expect(init.signal).toBe(options.signal)
  expect(JSON.parse(String(init.body))).toEqual({
    method: "app.action",
    params: { name: "liveCard.load", input: { cardId: "one" } },
  })
})

it("delivers read batches and summaries independently while another card is refreshing", async () => {
  const socket = openSocket()
  const pending = actions.liveCard.load({ cardId: "one" })
  const summaries = actions.liveCard.readSummaries({ cardIds: ["one", "two"] })
  const feed = (feedId: string) => daemonCall<string[]>("app.readItems", { feedId, itemIds: ["same"] })
  const first = feed("first")
  const second = feed("second")
  expect(socket.call(1)).toMatchObject({ method: "app.action", params: { name: "liveCard.readSummaries", input: { cardIds: ["one", "two"] } } })
  expect(socket.call(2)).toMatchObject({ method: "app.readItems", params: { feedId: "first", itemIds: ["same"] } })
  expect(socket.call(3)).toMatchObject({ method: "app.readItems", params: { feedId: "second", itemIds: ["same"] } })
  socket.receive({ id: socket.call(3).id, result: ["same"] })
  expect(await second).toEqual(["same"])
  socket.receive({ id: socket.call(1).id, result: [{ cardId: "two" }] })
  expect(await summaries).toEqual<{ cardId: string }[]>([{ cardId: "two" }])
  socket.receive({ id: socket.call(2).id, result: [] })
  expect(await first).toEqual([])
  socket.receive({ id: socket.call(0).id, result: { cardId: "one", content: null } })
  expect((await pending).content).toBeNull()
  expect(http).not.toHaveBeenCalled()
})

it("distinguishes batch replies without scanning or copying their rows", () => {
  const ids = ["one", "two"]
  const read = socketRead("app.readItems", { feedId: "feed", itemIds: ids })!
  const summaries = socketRead("app.action", { name: "liveCard.readSummaries", input: { cardIds: ids } })!
  const rows = ids.map(cardId => ({ cardId, feed: null, inputKey: "", revision: 1, definitionStatus: "pending" as const }))
  for (const [call, result] of [[read, ids.slice()], [summaries, rows]] as const) {
    Object.defineProperty(result, 1, { get() {
      throw new Error("Unexpected batch scan")
    } })
    expect(socketResult(call, { id: call.id, result })).toBe(result)
  }
})

it("rejects a different card even when the request ID matches", async () => {
  const socket = openSocket()
  const pending = actions.liveCard.readSnapshot({ cardId: "one" })
  socket.receive({ id: socket.call(0).id, result: { cardId: "other", content: null } })
  await expect(pending).rejects.toThrow("Mismatched LiveCard response")
})

it("keeps invalid and oversized batches off the socket, and keeps serving other requests", async () => {
  const socket = openSocket()
  await actions.liveCard.readSummaries({ cardIds: ["one", "one"] })
  await actions.liveCard.readSummaries({ cardIds: Array.from({ length: MAX_CARD_IDS + 1 }, (_, i) => String(i)) })
  await daemonCall("app.readItems", { feedId: "feed", itemIds: Array.from({ length: MAX_READ_ITEM_BATCH + 1 }, (_, i) => String(i)) })
  await daemonCall("app.readItems", { feedId: "feed", itemIds: ["x".repeat(MAX_WEB_INPUT_BYTES)] })
  const sparseIds: string[] = []
  sparseIds[1] = "two"
  await actions.liveCard.readSummaries({ cardIds: sparseIds })
  await daemonCall("app.action", { name: "liveCard.load", input: { cardId: "one", extra: true } })
  expect(http).toHaveBeenCalledTimes(6)
  expect(http.mock.calls[2]?.[1].priority).toBe("low")
  const summaries = actions.liveCard.readSummaries({ cardIds: ["one"] })
  socket.receive({ id: socket.call(0).id, result: ["item"] })
  await expect(summaries).rejects.toThrow("Invalid LiveCard summaries")
  const read = daemonCall("app.readItems", { feedId: "feed", itemIds: ["item"] })
  socket.receive({ id: socket.call(1).id, result: [{ cardId: "two" }] })
  await expect(read).rejects.toThrow("Invalid read status response")
  const latest = actions.liveCard.readSummaries({ cardIds: [] })
  socket.receive({ id: socket.call(2).id, result: [] })
  expect(await latest).toEqual([])
})

it("limits the encoded frame size without excluding valid batches of long IDs", async () => {
  const socket = openSocket()
  const read = (prefix: string) => daemonCall("app.readItems", {
    feedId: "feed",
    itemIds: Array.from({ length: 150 }, (_, index) => prefix.repeat(5000) + index),
  })
  const valid = read("x")
  socket.receive({ id: socket.call(0).id, result: [] })
  expect(await valid).toEqual([])
  expect(http).not.toHaveBeenCalled()
  await read("中")
  expect(http).toHaveBeenCalledOnce()
  expect(socket.sent).toHaveLength(1)
  expect(socket.readyState).toBe(TestSocket.OPEN)
})

it("cancels one request and drops late replies without interrupting other cards", async () => {
  const socket = openSocket()
  const controller = new AbortController()
  const first = actions.liveCard.load({ cardId: "first" }, { signal: controller.signal })
  const second = actions.liveCard.readSnapshot({ cardId: "second" })
  controller.abort()
  await expect(first).rejects.toBe(controller.signal.reason)
  expect(socket.sent[2]).toEqual({ type: "cancel", id: socket.call(0).id })
  socket.receive({ id: socket.call(0).id, result: {} })
  socket.receive({ id: socket.call(1).id, result: { cardId: "second", content: null } })
  expect((await second).content).toBeNull()
  const cancelled = daemonCall("app.action", { name: "liveCard.load", input: { cardId: "third" } }, { signal: controller.signal })
  await expect(cancelled).rejects.toBe(controller.signal.reason)
  expect(socket.sent).toHaveLength(3)
  expect(http).not.toHaveBeenCalled()
})

it("counts cancelled calls until their workers acknowledge cancellation", async () => {
  const socket = openSocket()
  const controllers = Array.from({ length: MAX_PENDING_WEB_CALLS }, () => new AbortController())
  const pending = controllers.map(({ signal }, i) => actions.liveCard.load({ cardId: String(i) }, { signal }))
  const settled = Promise.allSettled(pending)
  controllers.forEach(controller => controller.abort())
  expect((await settled).every(call => call.status === "rejected")).toBe(true)
  expect(socket.sent.filter(frame => frame.type === "cancel")).toHaveLength(MAX_PENDING_WEB_CALLS)
  await actions.liveCard.readSnapshot({ cardId: "first" })
  expect(http).toHaveBeenCalledOnce()
  socket.receive({ id: socket.call(0).id, error: { message: "Cancelled", code: "ABORTED" } })
  const next = actions.liveCard.readSnapshot({ cardId: "next" })
  socket.receive({ id: socket.call(socket.sent.length - 1).id, result: { cardId: "next", content: null } })
  expect((await next).cardId).toBe("next")
  expect(http).toHaveBeenCalledOnce()
})

it("uses heartbeat, replays watches after interruption and never replays an outstanding call", async () => {
  const connected = vi.fn()
  daemonEvents.addEventListener("reconnected", connected)
  try {
    connectDaemonEvents()
    const socket = sockets[0]!
    socket.receive(initial)
    setObservedCards(["first"])
    await vi.advanceTimersByTimeAsync(45_000)
    socket.receive(null)
    await vi.advanceTimersByTimeAsync(59_999)
    expect(socket.readyState).toBe(TestSocket.OPEN)
    const pending = actions.liveCard.load({ cardId: "first" })
    const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" })
    await vi.advanceTimersByTimeAsync(1)
    await rejected
    setObservedCards(["second"])
    await vi.advanceTimersByTimeAsync(2000)
    const next = sockets[1]!
    next.receive(initial)
    expect(next.sent).toEqual([{ type: "watch", cardIds: ["second"] }])
    expect(connected.mock.calls.map(([event]) => event.detail.initial)).toEqual([true, false])
    const read = actions.liveCard.readSnapshot({ cardId: "second" })
    next.receive({ id: next.call(1).id })
    await expect(read).rejects.toThrow("connection closed")
    expect(http).not.toHaveBeenCalled()
  } finally {
    daemonEvents.removeEventListener("reconnected", connected)
  }
})

it.each(["rejected", "stalled", "cross-origin"])("uses SSE and HTTP after a %s WebSocket handshake", async (scenario) => {
  if (scenario === "cross-origin")
    setDaemonBackend("http://192.168.1.2:2333")
  const disconnected = vi.fn()
  daemonEvents.addEventListener("disconnected", disconnected)
  try {
    connectDaemonEvents()
    if (scenario === "rejected")
      sockets[0]!.close()
    if (scenario === "stalled") {
      await vi.advanceTimersByTimeAsync(120)
      expect(http).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1880)
    }
    await vi.advanceTimersByTimeAsync(0)
    await actions.liveCard.load({ cardId: "first" })
    await actions.liveCard.readSummaries({ cardIds: ["first"] })
    await daemonCall("app.readItems", { feedId: "feed", itemIds: ["one"] })
    expect(sockets.length).toBe(scenario === "cross-origin" ? 0 : 1)
    expect(http.mock.calls.map(([url]) => new URL(url, location.origin).pathname)).toEqual(["/api/events", "/api/rpc", "/api/rpc", "/api/rpc"])
    expect(disconnected).not.toHaveBeenCalled()
  } finally {
    daemonEvents.removeEventListener("disconnected", disconnected)
  }
})
