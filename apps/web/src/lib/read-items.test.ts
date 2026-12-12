import { expect, it, vi } from "bun:test"
import { itemReadIdentity, ItemReadState } from "./read-items"

const identity = (itemId: string, feedId = "feed") => ({ feedId, itemId })

it("batches mounted IDs, shares duplicate rows and updates only matching listeners", async () => {
  const read = vi.fn(async (_feedId: string, _urls: string[], _signal: AbortSignal) => ["https://example.com/one"])
  const state = new ItemReadState({ read, mark: vi.fn(), reportError: vi.fn() })
  const one = vi.fn()
  const duplicate = vi.fn()
  const two = vi.fn()
  const off = [state.observe(identity("https://example.com/one"), one), state.observe(identity("https://example.com/one"), duplicate), state.observe(identity("https://example.com/two"), two)]
  await vi.waitFor(() => expect(one).toHaveBeenLastCalledWith(true))
  expect(read).toHaveBeenCalledOnce()
  expect(read.mock.calls[0]![1]).toEqual(["https://example.com/one", "https://example.com/two"])
  expect(duplicate).toHaveBeenLastCalledWith(true)
  expect(two).toHaveBeenCalledExactlyOnceWith(false)
  state.receive({ feedId: "feed", itemIds: ["https://example.com/two"] })
  expect(two).toHaveBeenLastCalledWith(true)
  expect(one).toHaveBeenCalledTimes(2)
  off.forEach(dispose => dispose())
  await Promise.resolve()
  expect(read).toHaveBeenCalledOnce()
  const remounted = vi.fn()
  const dispose = state.observe(identity("https://example.com/one"), remounted)
  expect(remounted).toHaveBeenCalledExactlyOnceWith(true)
  await Promise.resolve()
  expect(read).toHaveBeenCalledOnce()
  dispose()
})

it("reuses confirmed unread rows on remount and applies local, remote and reconnect updates", async () => {
  const read = vi.fn().mockResolvedValueOnce(["seen"]).mockResolvedValueOnce(["local", "remote", "later"])
  const mark = vi.fn().mockResolvedValue(undefined)
  const state = new ItemReadState({ read, mark, reportError: vi.fn() })
  const seen = vi.fn()
  const rows = { local: vi.fn(), remote: vi.fn(), later: vi.fn() }
  const off = [state.observe(identity("seen"), seen), ...Object.keys(rows).map(id => state.observe(identity(id), vi.fn()))]
  await vi.waitFor(() => expect(seen).toHaveBeenLastCalledWith(true))
  off.forEach(dispose => dispose())

  const remounted = Object.entries(rows).map(([id, listener]) => state.observe(identity(id), listener))
  await Promise.resolve()
  expect(read).toHaveBeenCalledOnce()
  for (const listener of Object.values(rows))
    expect(listener).toHaveBeenCalledExactlyOnceWith(false)
  await state.mark(identity("local"))
  expect(mark).toHaveBeenCalledOnce()
  state.receive({ feedId: "feed", itemIds: ["remote"] })
  expect(rows.local).toHaveBeenLastCalledWith(true)
  expect(rows.remote).toHaveBeenLastCalledWith(true)
  expect(rows.later).toHaveBeenCalledExactlyOnceWith(false)
  state.refresh()
  await vi.waitFor(() => expect(rows.later).toHaveBeenLastCalledWith(true))
  expect(read).toHaveBeenCalledTimes(2)
  remounted.forEach(dispose => dispose())
})

it("retries a failed lookup when the row mounts again", async () => {
  const read = vi.fn().mockRejectedValueOnce(new Error("Unavailable")).mockResolvedValueOnce(["item"])
  const reportError = vi.fn()
  const state = new ItemReadState({ read, mark: vi.fn(), reportError })
  const off = state.observe(identity("item"), vi.fn())
  await vi.waitFor(() => expect(reportError).toHaveBeenCalledOnce())
  off()
  const listener = vi.fn()
  const dispose = state.observe(identity("item"), listener)
  await vi.waitFor(() => expect(listener).toHaveBeenLastCalledWith(true))
  expect(read).toHaveBeenCalledTimes(2)
  dispose()
})

it("keeps confirmed marks through late lookups and skips repeated marks", async () => {
  let finishRead!: (urls: string[]) => void
  const read = vi.fn((_feedId: string, _urls: string[], _signal: AbortSignal) => new Promise<string[]>((resolve) => {
    finishRead = resolve
  }))
  const mark = vi.fn().mockResolvedValue(undefined)
  const state = new ItemReadState({ read, mark, reportError: vi.fn() })
  const listener = vi.fn()
  const off = state.observe(identity("https://example.com/one"), listener)
  await Promise.resolve()
  const pending = state.mark(identity("https://example.com/one"))
  expect(state.mark(identity("https://example.com/one"))).toBe(pending)
  expect(listener).toHaveBeenCalledExactlyOnceWith(false)
  await pending
  expect(listener).toHaveBeenLastCalledWith(true)
  const remote = state.observe(identity("https://example.com/remote"), vi.fn())
  finishRead([])
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  finishRead([])
  await Promise.resolve()
  expect(listener).toHaveBeenCalledTimes(2)
  await state.mark(identity("https://example.com/one"))
  expect(mark).toHaveBeenCalledOnce()
  off()
  remote()
})

it("retains unread state after a failed mark and permits an explicit retry", async () => {
  const url = "https://example.com/failed"
  const listener = vi.fn()
  const mark = vi.fn().mockRejectedValueOnce(new Error("Write failed")).mockResolvedValue(undefined)
  const state = new ItemReadState({ read: async () => [], mark, reportError: vi.fn() })
  const off = state.observe(identity(url), listener)
  await expect(state.mark(identity(url))).rejects.toThrow("Write failed")
  expect(listener).toHaveBeenCalledExactlyOnceWith(false)
  await state.mark(identity(url))
  expect(listener).toHaveBeenLastCalledWith(true)
  expect(mark).toHaveBeenCalledTimes(2)
  off()
})

it("bounds batches and cancels lookup work when all rows unmount", async () => {
  const read = vi.fn(async (_feedId: string, _urls: string[], _signal: AbortSignal): Promise<string[]> => [])
  const errors = vi.fn()
  const state = new ItemReadState({ read, mark: vi.fn(), reportError: errors })
  const off = Array.from({ length: 450 }, (_, index) => state.observe(identity(`https://example.com/${index}`), vi.fn()))
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3))
  expect(read.mock.calls.map(([, urls]) => urls.length)).toEqual([200, 200, 50])
  off.forEach(dispose => dispose())

  let signal!: AbortSignal
  read.mockImplementationOnce((_feedId, _urls, nextSignal) => {
    signal = nextSignal
    return new Promise((_resolve, reject) => nextSignal.addEventListener("abort", () => reject(nextSignal.reason)))
  })
  const cancel = state.observe(identity("https://example.com/pending"), vi.fn())
  await Promise.resolve()
  cancel()
  expect(signal.aborted).toBe(true)
  await Promise.resolve()
  expect(errors).not.toHaveBeenCalled()
})

it("separates identical item IDs across Feeds and groups their lookups", async () => {
  const read = vi.fn(async (feedId: string) => feedId === "one" ? ["same"] : [])
  const state = new ItemReadState({ read, mark: vi.fn(), reportError: vi.fn() })
  const one = vi.fn()
  const two = vi.fn()
  const off = [state.observe(identity("same", "one"), one), state.observe(identity("same", "two"), two)]
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  expect(read.mock.calls.map(call => call[0])).toEqual(["one", "two"])
  expect(one).toHaveBeenLastCalledWith(true)
  expect(two).toHaveBeenCalledExactlyOnceWith(false)
  off.forEach(dispose => dispose())
})

it("uses authored IDs before URLs and requires a Feed identity", () => {
  expect(itemReadIdentity("feed", { id: "article", url: "https://example.com" })).toEqual(identity("article"))
  expect(itemReadIdentity("feed", { url: "https://example.com" })).toEqual(identity("https://example.com"))
  expect(itemReadIdentity(undefined, { id: "article", url: "https://example.com" })).toBeUndefined()
})

it("rechecks read entries after reconnect so a cleared cache resets them", async () => {
  const read = vi.fn().mockResolvedValueOnce(["item"]).mockResolvedValueOnce([])
  const state = new ItemReadState({ read, mark: vi.fn(), reportError: vi.fn() })
  const listener = vi.fn()
  const off = state.observe(identity("item"), listener)
  await vi.waitFor(() => expect(listener).toHaveBeenLastCalledWith(true))
  state.refresh()
  await vi.waitFor(() => expect(listener).toHaveBeenLastCalledWith(false))
  expect(read).toHaveBeenCalledTimes(2)
  off()
})
