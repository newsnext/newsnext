import { expect, it, vi } from "vitest"
import { streamMessages } from "./message-transport"
import { NewsNextError } from "./protocol"

it("preserves Source login metadata and closes the Widget connection on failure", async () => {
  vi.stubGlobal("window", new EventTarget())
  const close = vi.fn()
  try {
    const stream = streamMessages({ method: "actions.execute" }, {}, (_payload, receive) => ({
      send: (message) => {
        if (message.type === "next") receive({ version: 1, type: "error", error: { code: "SOURCE_LOGIN_REQUIRED", message: "Sign in", loginUrl: "https://example.com/login" } })
      },
      close,
    }))
    const error = await stream.next().catch(error => error)
    expect(error).toBeInstanceOf(NewsNextError)
    expect(error).toMatchObject({ code: "SOURCE_LOGIN_REQUIRED", loginUrl: "https://example.com/login" })
    expect(close).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllGlobals()
  }
})

it("cancels pending Widget requests and releases the connection", async () => {
  vi.stubGlobal("window", new EventTarget())
  const controller = new AbortController()
  const close = vi.fn()
  const controls: string[] = []
  try {
    const stream = streamMessages({ method: "actions.execute" }, { signal: controller.signal }, () => ({
      send: (message) => {
        controls.push(message.type)
        if (message.type === "next") queueMicrotask(() => controller.abort())
      },
      close,
    }))
    await expect(stream.next()).rejects.toMatchObject({ code: "ABORTED" })
    expect(controls).toEqual(["next", "cancel"])
    expect(close).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllGlobals()
  }
})
