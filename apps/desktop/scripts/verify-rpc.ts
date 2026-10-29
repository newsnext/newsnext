import type { ClientEvent, DesktopConnection } from "@newsnext/application/transport"
import type { DesktopDaemon } from "../src/daemon.ts"
import type { DesktopRPC } from "../src/rpc-schema.ts"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { runInNewContext } from "node:vm"
import { defineElectrobunRPC } from "../.hutch/devkit/api/shared/rpc.ts"
import { ClientSession } from "../src/client-session.ts"
import { desktopPreload, externalUrl } from "../src/navigation.ts"
import { WindowReadiness } from "../src/window-readiness.ts"

/** Exercises the packaged preload and Electrobun wire format without a browser. */
export async function verifyRPC(resources: string, daemon: DesktopDaemon): Promise<void> {
  const externalLinks: string[] = []
  const fallbackOpens: unknown[][] = []
  let receive: (packet: unknown) => void = () => {
    throw new Error("Host transport is unavailable")
  }
  const page = Object.assign(new EventTarget(), {
    location: new URL("views://web/index.html"),
    top: undefined as unknown,
    __electrobun: {} as { receiveMessageFromHost?: (packet: unknown) => void },
    __NEWSNEXT_DESKTOP__: undefined as Promise<DesktopConnection> | undefined,
    open: (...input: unknown[]) => {
      fallbackOpens.push(input)
      return null
    },
    __electrobunHostBridge: { postMessage: (packet: string) => {
      queueMicrotask(() => receive(JSON.parse(packet)))
    } },
  })
  page.top = page
  let session: ClientSession
  const readiness = new WindowReadiness(() => {}, (error) => {
    throw error
  })
  const rpc = defineElectrobunRPC<DesktopRPC, "bun">("bun", {
    maxRequestTime: 5000,
    handlers: {
      requests: {
        connect: async ({ id }) => {
          const connection = await session.connect()
          readiness.start(id)
          return { id, ...connection }
        },
        request: async input => ({ id: input.id, response: await session.request(input) }),
        rendered: ({ id, error }) => readiness.complete(id, error),
      },
      messages: {
        cancel: ({ id }) => session.cancel(id),
        openExternal: ({ url }) => {
          const external = externalUrl(url)
          if (external) externalLinks.push(external)
        },
      },
    },
  })
  session = new ClientSession(daemon, (event) => {
    void rpc.send.event(event)
  })
  rpc.setTransport({
    registerHandler(handler) {
      receive = handler
    },
    send(packet) {
      queueMicrotask(() => page.__electrobun.receiveMessageFromHost?.(JSON.parse(JSON.stringify(packet))))
    },
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const preload = desktopPreload(await readFile(join(resources, "app", "desktop-bridge.js"), "utf8"))
    const routes: string[] = []
    class History {
      pushState(_data: unknown, _title: string, url?: string | URL | null): void {
        routes.push(`push:${url}`)
      }

      replaceState(_data: unknown, _title: string, url?: string | URL | null): void {
        routes.push(`replace:${url}`)
      }
    }
    const history = new History()
    // Simulate Electrobun's instance wrappers swallowing modified SPA navigation.
    history.pushState = history.replaceState = () => {
      throw new Error("SPA navigation was intercepted")
    }
    // A Widget frame must not connect or replace the main document's session.
    const widgetPage = { top: page, location: new URL("http://127.0.0.1/insights/clock/index.html") }
    runInNewContext(preload, { window: widgetPage })
    assert.equal("__NEWSNEXT_DESKTOP__" in widgetPage, false)
    runInNewContext(preload, {
      window: page,
      location: page.location,
      History,
      history,
      crypto: globalThis.crypto,
      console,
      Promise,
      DOMException,
      URL,
      WebSocket,
      Blob,
      performance,
      setTimeout,
      clearTimeout,
    })
    const connection = await Promise.race([
      page.__NEWSNEXT_DESKTOP__!,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("Desktop RPC handshake timed out")), 5000)
      }),
    ])
    clearTimeout(timer)
    assert.equal(readiness.state, "loading")
    await connection.rendered()
    assert.equal(readiness.state, "ready")
    assert.equal(connection.backend, await daemon.connect())
    history.pushState({}, "", "/board/main")
    history.replaceState({}, "", "/board/main?layer=next")
    assert.deepEqual(routes, ["push:/board/main", "replace:/board/main?layer=next"])
    // Exercise the actual packaged bridge, including programmatic source/home links.
    page.open("https://example.com/source", "_blank")
    page.open("blob:views://web/export", "_blank")
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.deepEqual(externalLinks, ["https://example.com/source"])
    assert.deepEqual(fallbackOpens, [["blob:views://web/export", "_blank", undefined]])
    const state = await connection.transport.request({ type: "call", method: "app.state" })
    assert.deepEqual(state, JSON.parse(JSON.stringify(await daemon.client.request({ type: "call", method: "app.state" }, { origin: connection.backend, signal: new AbortController().signal }))))
    const frames = await connection.transport.request({ type: "insight", input: { version: 1, method: "actions.list" } })
    assert.ok(Array.isArray(frames))
    await assert.rejects(() => connection.transport.request({ type: "call", method: "stop" }), /Method unavailable/)
    const events: ClientEvent[] = []
    const unsubscribe = connection.transport.subscribe(event => events.push(event))
    daemon.client.application.app.emit("event", { name: "verify.event", payload: { value: 42 } })
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.deepEqual(events, [{ name: "verify.event", payload: { value: 42 } }])
    unsubscribe()
    const controller = new AbortController()
    const canceled = connection.transport.request({ type: "call", method: "app.state" }, controller.signal)
    controller.abort(new DOMException("Canceled", "AbortError"))
    await assert.rejects(canceled, /Canceled/)
    console.log("Packaged desktop RPC handshake, external links, application calls, SDK frames, errors, events and cancellation verified")
  } finally {
    clearTimeout(timer)
    page.dispatchEvent(new Event("pagehide"))
    session.dispose()
    readiness.dispose()
  }
}
