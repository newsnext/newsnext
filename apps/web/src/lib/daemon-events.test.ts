import type { ApplicationState } from "@newsnext/application/transport"
import type { LiveCardReadResult } from "@newsnext/sdk/models"
import type { DaemonEventName } from "./daemon-events"
import { expect, expectTypeOf, it, vi } from "bun:test"
import { daemonEvents } from "./daemon"
import { subscribeDaemonEvent } from "./daemon-events"

vi.mock("./daemon", () => ({ daemonEvents: new EventTarget() }))

it("delivers only the subscribed payload and removes that subscriber independently", () => {
  const first = vi.fn()
  const second = vi.fn()
  const removeFirst = subscribeDaemonEvent("itemsRead", (urls) => {
    expectTypeOf(urls).toEqualTypeOf<{ feedId: string, itemIds: string[] }>()
    first(urls)
  })
  const removeSecond = subscribeDaemonEvent("itemsRead", second)
  try {
    daemonEvents.dispatchEvent(new CustomEvent("itemsRead", { detail: { feedId: "feed", itemIds: ["first"] } }))
    daemonEvents.dispatchEvent(new CustomEvent("widget.changed", { detail: { widgetId: "widget", inputKey: "0123456789abcdef" } }))
    expect(first).toHaveBeenCalledExactlyOnceWith({ feedId: "feed", itemIds: ["first"] })
    expect(second).toHaveBeenCalledOnce()
    removeFirst()
    daemonEvents.dispatchEvent(new CustomEvent("itemsRead", { detail: { feedId: "feed", itemIds: ["second"] } }))
    expect(first).toHaveBeenCalledOnce()
    expect(second).toHaveBeenLastCalledWith({ feedId: "feed", itemIds: ["second"] })
  } finally {
    removeFirst()
    removeSecond()
  }
})

it("keeps connection signals local and infers domain payloads from wire contracts", () => {
  const reconnected = vi.fn()
  const removeReconnected = subscribeDaemonEvent("reconnected", (payload) => {
    expectTypeOf(payload).toEqualTypeOf<{ initial: boolean }>()
    expect(payload.initial).toBe(true)
    reconnected()
  })
  const removeState = subscribeDaemonEvent("state", (payload) => {
    expectTypeOf(payload.settings).toEqualTypeOf<ApplicationState["settings"]>()
    expectTypeOf(payload.data).toEqualTypeOf<ApplicationState["data"]>()
  })
  const removeCard = subscribeDaemonEvent("liveCard.changed", (payload) => {
    expectTypeOf(payload.state).toEqualTypeOf<LiveCardReadResult>()
  })
  expectTypeOf<Extract<DaemonEventName, "unknown.event">>().toBeNever()
  try {
    daemonEvents.dispatchEvent(new CustomEvent("reconnected", { detail: { initial: true } }))
    expect(reconnected).toHaveBeenCalledOnce()
    removeReconnected()
    daemonEvents.dispatchEvent(new Event("reconnected"))
    expect(reconnected).toHaveBeenCalledOnce()
  } finally {
    removeReconnected()
    removeState()
    removeCard()
  }
})
