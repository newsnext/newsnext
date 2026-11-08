import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createRebuildQueue } from "./rebuild-queue"

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it("debounces changes and preserves a pending full rebuild", async () => {
  const build = vi.fn(async () => {})
  const queue = createRebuildQueue(build, vi.fn())
  queue.schedule("full")
  await vi.advanceTimersByTimeAsync(100)
  queue.schedule("runtime")
  await vi.advanceTimersByTimeAsync(199)
  expect(build).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(build).toHaveBeenCalledExactlyOnceWith("full")
  await queue.close()
})

function controlledBuilds() {
  const executions: { resolve: () => void, reject: (error: Error) => void }[] = []
  const build = vi.fn((_change: "full" | "runtime") => new Promise<void>((resolve, reject) => executions.push({ resolve, reject })))
  const reportError = vi.fn()
  const queue = createRebuildQueue(build, reportError)
  return { executions, build, reportError, queue }
}

it("serializes builds and waits for the last edit without a redundant follow-up", async () => {
  const { executions, build, queue } = controlledBuilds()
  queue.schedule("runtime")
  await vi.advanceTimersByTimeAsync(200)
  queue.schedule("runtime")
  await vi.advanceTimersByTimeAsync(200)
  expect(build).toHaveBeenCalledTimes(1)
  queue.schedule("full")
  executions[0]!.resolve()
  await vi.advanceTimersByTimeAsync(199)
  expect(build).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(build).toHaveBeenNthCalledWith(2, "full")
  executions[1]!.resolve()
  await vi.advanceTimersByTimeAsync(1000)
  expect(build).toHaveBeenCalledTimes(2)
  await queue.close()
})

it("retains queued changes when the active build fails", async () => {
  const { executions, build, reportError, queue } = controlledBuilds()
  queue.schedule("runtime")
  await vi.advanceTimersByTimeAsync(200)
  queue.schedule("full")
  await vi.advanceTimersByTimeAsync(200)
  const error = new Error("Build failed")
  executions[0]!.reject(error)
  await vi.advanceTimersByTimeAsync(0)
  expect(reportError).toHaveBeenCalledExactlyOnceWith(error)
  expect(build).toHaveBeenNthCalledWith(2, "full")
  executions[1]!.resolve()
  await queue.close()
})

it("stops scheduling on close and waits for the active preparation", async () => {
  const { executions, build, queue } = controlledBuilds()
  queue.schedule("runtime")
  await vi.advanceTimersByTimeAsync(200)
  queue.schedule("full")
  let closed = false
  const closing = queue.close().then(() => closed = true)
  queue.schedule("runtime")
  await vi.advanceTimersByTimeAsync(1000)
  expect(closed).toBe(false)
  expect(build).toHaveBeenCalledTimes(1)
  executions[0]!.resolve()
  await closing
  expect(closed).toBe(true)
})
