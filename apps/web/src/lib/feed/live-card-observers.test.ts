import { QueryClient, QueryObserver } from "@tanstack/solid-query"
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "bun:test"
import { observeActiveLiveCards } from "./live-card-observers"

function options(id: string, enabled = true) {
  return { queryKey: ["card", id], initialData: id, staleTime: Infinity, enabled }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

it("combines card activations from separate microtasks into a single watch update", async () => {
  const client = new QueryClient()
  const send = vi.fn()
  const stop = observeActiveLiveCards(client, send)
  const ids = Array.from({ length: 9 }, (_, index) => String(index))
  const observers = ids.map(id => new QueryObserver(client, options(id, false)))
  const unsubscribers = observers.map(observer => observer.subscribe(() => {}))
  vi.advanceTimersByTime(1)
  for (const [index, observer] of observers.entries()) {
    observer.setOptions(options(ids[index]!))
    await Promise.resolve()
  }
  expect(send).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(send).toHaveBeenCalledExactlyOnceWith(ids)
  stop()
  unsubscribers.forEach(unsubscribe => unsubscribe())
  client.clear()
})

it("tracks enabled card queries across retained rows, shared previews and Board switches", () => {
  const client = new QueryClient()
  const board = new QueryObserver(client, options("b"))
  const stopBoard = board.subscribe(() => {})
  const send = vi.fn()
  const stop = observeActiveLiveCards(client, send)
  const preview = new QueryObserver(client, options("b"))
  const stopPreview = preview.subscribe(() => {})
  const other = new QueryObserver(client, options("a"))
  const stopOther = other.subscribe(() => {})
  const draft = new QueryObserver(client, { ...options("draft"), queryKey: ["feed", "draft"] })
  const stopDraft = draft.subscribe(() => {})
  onTestFinished(() => {
    stop()
    stopOther()
    stopBoard()
    stopPreview()
    stopDraft()
    client.clear()
  })
  vi.advanceTimersByTime(1)
  expect(send.mock.calls).toEqual([[["a", "b"]]])

  board.setOptions(options("b", false))
  client.setQueryData(["card", "b"], "Updated")
  client.setQueryData(["card", "cached"], "No observers")
  vi.advanceTimersByTime(1)
  expect(send).toHaveBeenCalledOnce()

  stopPreview()
  vi.advanceTimersByTime(1)
  expect(send).toHaveBeenLastCalledWith(["a"])
  other.setOptions(options("c"))
  board.setOptions(options("d"))
  vi.advanceTimersByTime(1)
  expect(send.mock.calls).toEqual([[["a", "b"]], [["a"]], [["c", "d"]]])

  board.setOptions(options("d", false))
  other.setOptions(options("c", false))
  vi.advanceTimersByTime(1)
  expect(send).toHaveBeenLastCalledWith([])
  expect(send).toHaveBeenCalledTimes(4)
})

it("seeds existing observers and clears them on disposal without publishing a queued change", () => {
  const client = new QueryClient()
  const observer = new QueryObserver(client, options("first"))
  const unsubscribe = observer.subscribe(() => {})
  const send = vi.fn()
  const stop = observeActiveLiveCards(client, send)
  vi.advanceTimersByTime(1)
  observer.setOptions(options("second"))
  stop()
  unsubscribe()
  client.clear()
  vi.advanceTimersByTime(1)
  expect(send.mock.calls).toEqual([[["first"]], [[]]])
})
