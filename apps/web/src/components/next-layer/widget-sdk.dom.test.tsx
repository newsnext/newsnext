/** @jest-environment happy-dom */
import { resolve } from "node:path"
import { expect, it, vi } from "bun:test"
import { daemonEvents, daemonWidget } from "@/lib/daemon"
import { bindWidgetSdk } from "./widget-sdk"

vi.mock("@/lib/daemon", () => ({ daemonEvents: new EventTarget(), daemonWidget: vi.fn(async () => [null]) }))

it("binds frame operations and storage notifications to the mounted placement", async () => {
  const postMessage = vi.fn()
  const child = { postMessage } as unknown as Window
  const iframe = { contentWindow: child } as HTMLIFrameElement
  const unbind = bindWidgetSdk(iframe, { widgetId: "clock", liveWidgetId: "here", refresh: async () => {} })
  const port = { close: vi.fn(), postMessage: vi.fn(), onmessage: null as null | ((e: { data: unknown }) => void) }
  const send = (source: Window) => window.dispatchEvent(new MessageEvent("message", { source, ports: [port as unknown as MessagePort], data: { type: "newsnext.widget.sdk", version: 1, request: { method: "instance.set", key: "note", value: "ok", widgetId: "other", liveWidgetId: "there" } } }))
  try {
    send(window)
    expect(port.onmessage).toBeNull()
    send(child)
    port.onmessage?.({ data: { type: "next" } })
    await Promise.resolve()
    expect(daemonWidget).toHaveBeenCalledWith(expect.objectContaining({ widgetId: "clock", liveWidgetId: "here", key: "note" }), expect.anything())
    const notify = (liveWidgetId: string) => daemonEvents.dispatchEvent(new CustomEvent("widget.storageChanged", { detail: { liveWidgetId, keys: ["note"] } }))
    notify("there")
    expect(postMessage).not.toHaveBeenCalled()
    notify("here")
    expect(postMessage).toHaveBeenCalledWith({ type: "newsnext.widget.storage", version: 1, keys: ["note"] }, "*")
    unbind()
    notify("here")
    expect(postMessage).toHaveBeenCalledOnce()
    expect(port.close).toHaveBeenCalled()
  } finally {
    unbind()
  }
})

it("publishes raw data only from the parent and supports unsubscribe", async () => {
  const { widget } = await import(resolve("apps/web/public/widgets/newsnext.js"))
  const change = vi.fn()
  const unsubscribe = widget.on("data", change)
  const ready = widget.ready()
  const send = (type: string, data: Record<string, unknown>, source: Window | null = window) => window.dispatchEvent(new MessageEvent("message", { source, data: { type: `newsnext.widget.${type}`, version: 1, ...data } }))
  send("data", { widgetId: "spoof" }, null)
  expect(widget.id).toBeUndefined()
  send("theme", { theme: "blue" })
  send("data", { widgetId: "clock", liveWidgetId: "here", data: null, active: true, refreshedAt: 1 })
  await ready
  expect(widget.theme).toBe("blue")
  expect(widget.visible).toBe(true)
  expect(widget.data).toBeNull()
  expect(change).toHaveBeenCalledWith(null)
  unsubscribe()
  send("data", { widgetId: "clock", liveWidgetId: "here", data: [1], refreshedAt: 2 })
  expect(widget.data).toEqual([1])
  expect(change).toHaveBeenCalledOnce()
})
