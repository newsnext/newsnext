import type { EventEnvelope } from "@newsnext/internal-contracts/events"
import type { CardSocketInput, CardSocketResponse, RPCMethod } from "@newsnext/internal-contracts/rpc"
import type { DaemonCallOptions, ReadReply } from "./daemon-rpc"
import { MAX_CARD_IDS, MAX_PENDING_WEB_CALLS, MAX_WEB_INPUT_BYTES } from "@newsnext/internal-contracts/web-limits"
import { rpcError, socketRead, socketResult, validCardId } from "./daemon-rpc"

interface PendingRead {
  resolve: (reply: ReadReply) => void
  reject: (error: unknown) => void
}
interface CardSocket {
  pending: Map<string, PendingRead | null>
  send: (message: CardSocketInput) => boolean
}
export interface StreamEvents {
  connected: () => void
  receive: (event: EventEnvelope) => void
  activity: () => void
}

let active: CardSocket | undefined
let observed: string[] = []

export function setObservedCards(cardIds: string[]): void {
  observed = cardIds.filter(validCardId).slice(0, MAX_CARD_IDS)
  active?.send({ type: "watch", cardIds: observed })
}

/** Return undefined only before sending. Never replay an outstanding load over HTTP. */
export function trySocketRead(method: RPCMethod, params: unknown, { signal, previousItems }: DaemonCallOptions): Promise<unknown> | undefined {
  const connection = active
  if (!connection || connection.pending.size >= MAX_PENDING_WEB_CALLS)
    return
  const message = socketRead(method, params, previousItems)
  if (!message || !connection.send(message))
    return
  const { id } = message
  const pending = Promise.withResolvers<ReadReply>()
  connection.pending.set(id, pending)
  const cancel = () => {
    if (!connection.pending.has(id))
      return
    // The daemon releases the slot only after the cancelled worker exits.
    connection.pending.set(id, null)
    pending.reject(signal?.reason)
    connection.send({ type: "cancel", id })
  }
  signal?.addEventListener("abort", cancel, { once: true })
  return pending.promise.finally(() => signal?.removeEventListener("abort", cancel))
    .then(reply => socketResult(message, reply, previousItems))
}

/** Resolves false for a failed handshake so the existing SSE stream can take over. */
export function runCardSocket(origin: string, signal: AbortSignal, events: StreamEvents): Promise<boolean> {
  const url = new URL("/api/live", origin)
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
  return new Promise((resolve) => {
    let socket: WebSocket
    try {
      socket = new window.WebSocket(url.href)
    } catch {
      resolve(false)
      return
    }
    let ready = false
    let handshake: ReturnType<typeof setTimeout>
    const connection: CardSocket = {
      pending: new Map(),
      send(message) {
        if (socket.readyState !== window.WebSocket.OPEN) {
          finish()
          return false
        }
        const data = JSON.stringify(message)
        // UTF-8 takes at most three bytes per UTF-16 unit. Avoid a second
        // encoding for small requests, and keep oversized batches off this stream.
        if (data.length * 3 > MAX_WEB_INPUT_BYTES && new TextEncoder().encode(data).byteLength > MAX_WEB_INPUT_BYTES)
          return false
        socket.send(data)
        return true
      },
    }
    function finish() {
      clearTimeout(handshake)
      signal.removeEventListener("abort", finish)
      socket.onmessage = socket.onclose = socket.onerror = null
      if (active === connection)
        active = undefined
      for (const call of connection.pending.values())
        call?.reject(signal.reason ?? new Error("LiveCard connection closed"))
      connection.pending.clear()
      socket.close()
      resolve(ready)
    }
    handshake = setTimeout(finish, 2000)
    signal.addEventListener("abort", finish, { once: true })
    socket.onclose = socket.onerror = finish
    socket.onmessage = (message: MessageEvent<string>) => {
      try {
        const frame = JSON.parse(message.data) as EventEnvelope | CardSocketResponse | null
        events.activity()
        if (!ready) {
          if (!frame || !("name" in frame) || frame.name !== "state")
            return finish()
          clearTimeout(handshake)
          ready = true
          active = connection
          if (observed.length)
            connection.send({ type: "watch", cardIds: observed })
          events.receive(frame)
          events.connected()
        } else if (frame && "id" in frame) {
          const call = connection.pending.get(frame.id)
          if (call) {
            if ("error" in frame)
              call.reject(rpcError(frame.error))
            else if ("result" in frame)
              call.resolve(frame)
            else
              return finish()
          }
          connection.pending.delete(frame.id)
        } else if (frame) {
          events.receive(frame)
        }
      } catch {
        finish()
      }
    }
  })
}
