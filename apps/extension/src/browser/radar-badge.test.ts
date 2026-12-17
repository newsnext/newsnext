import { expect, it, vi } from "bun:test"

const mocks = vi.hoisted(() => ({
  tab: { id: 1, url: "https://example.test/a", title: "First" },
  setBadgeText: vi.fn(),
}))
vi.mock("@wxt-dev/browser", () => ({
  browser: { tabs: { query: async () => [mocks.tab] }, action: { setBadgeText: mocks.setBadgeText } },
}))
const { RadarBadge } = await import("./radar-badge")

it("coalesces badge updates, cancels stale work and permits retries", async () => {
  vi.useFakeTimers()
  const badge = new RadarBadge()
  const first = Promise.withResolvers<{ count: number }>()
  const rpc = vi.fn(async (_method: string, _input: unknown, _signal?: AbortSignal) => ({ count: 0 }))
    .mockReturnValueOnce(first.promise)
  const schedule = () => badge.schedule({ rpc })
  try {
    schedule()
    schedule()
    await vi.advanceTimersByTimeAsync(101)
    schedule()
    await vi.advanceTimersByTimeAsync(101)
    expect(rpc).toHaveBeenCalledTimes(1)
    mocks.tab.title = "Second"
    schedule()
    await vi.advanceTimersByTimeAsync(101)
    expect(rpc).toHaveBeenCalledTimes(1)
    mocks.tab.url = "https://example.test/b"
    schedule()
    await vi.advanceTimersByTimeAsync(101)
    expect(rpc.mock.calls[0]![2]!.aborted).toBe(true)
    first.resolve({ count: 12 })
    schedule()
    await vi.advanceTimersByTimeAsync(101)
    expect(rpc).toHaveBeenCalledTimes(2)
    expect(mocks.setBadgeText).toHaveBeenCalledTimes(1)
    expect(mocks.setBadgeText).toHaveBeenCalledWith({ tabId: 1, text: "" })
    await vi.advanceTimersByTimeAsync(1000)
    schedule()
    await vi.advanceTimersByTimeAsync(101)
    expect(rpc).toHaveBeenCalledTimes(3)
    badge.reset()
    schedule()
    await vi.advanceTimersByTimeAsync(101)
    expect(rpc).toHaveBeenCalledTimes(4)
  } finally {
    badge.reset()
    vi.useRealTimers()
  }
})
