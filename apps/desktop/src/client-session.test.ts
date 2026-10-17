import type { ClientEvent } from "@newsnext/application/transport"
import { expect, it, vi } from "vitest"
import { ClientSession } from "./client-session"

function fixture(request = vi.fn(async () => ({ value: 42 }))) {
  const listeners = new Set<(event: ClientEvent) => void>()
  const client = {
    request,
    subscribe(listener: (event: ClientEvent) => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
  const emit = vi.fn()
  const session = new ClientSession({ connect: async () => "http://127.0.0.1:7332", client, token: "resource-session" }, emit)
  return { session, client, listeners, emit }
}

it("replaces renderer subscriptions on reload and detaches them on close", async () => {
  const { session, listeners, emit } = fixture()
  await session.connect()
  await session.connect()
  expect(listeners.size).toBe(1)
  const event = { name: "workspace.changed", payload: { revision: 2 } }
  for (const listener of listeners) listener(event)
  expect(emit).toHaveBeenCalledExactlyOnceWith(event)
  session.dispose()
  expect(listeners.size).toBe(0)
})

it("cancels requests and disposes slow operations even when the operation ignores its signal", async () => {
  const request = vi.fn(() => new Promise<{ value: number }>(() => {}))
  const { session } = fixture(request)
  await session.connect()
  const first = session.request({ id: "one", input: { type: "call", method: "app.state" } })
  session.cancel("one")
  expect(await first).toMatchObject({ error: { message: "Request canceled" } })
  const second = session.request({ id: "two", input: { type: "call", method: "app.state" } })
  session.dispose()
  expect(await second).toMatchObject({ error: { message: "Desktop view closed" } })
})

it("preserves structured errors across native RPC", async () => {
  const { session } = fixture(vi.fn(async () => {
    throw Object.assign(new Error("Sign in"), { code: "LOGIN_REQUIRED", loginUrl: "https://example.com/login" })
  }))
  await session.connect()
  expect(await session.request({ id: "one", input: { type: "call", method: "app.state" } }))
    .toMatchObject({ error: { message: "Sign in", code: "LOGIN_REQUIRED", loginUrl: "https://example.com/login" } })
  session.dispose()
})

it("updates the HTTP resource origin after a Web port change", async () => {
  const { session, listeners, client } = fixture()
  await session.connect()
  for (const listener of listeners) listener({ name: "app.webServerChanged", payload: { port: 7444 } })
  await session.request({ id: "after-port-change", input: { type: "call", method: "app.state" } })
  expect(client.request).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ origin: "http://127.0.0.1:7444" }))
  session.dispose()
})
