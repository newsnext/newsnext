import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createRebuildQueue } from "./rebuild-queue"

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it("debounces repeated changes into one preparation", async () => {
  const build = vi.fn(async () => {})
  const queue = createRebuildQueue(build, vi.fn())
  queue.schedule()
  await vi.advanceTimersByTimeAsync(100)
  queue.schedule()
  await vi.advanceTimersByTimeAsync(199)
  expect(build).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(build).toHaveBeenCalledTimes(1)
  await queue.close()
})

function controlledBuilds() {
  const executions: { resolve: () => void, reject: (error: Error) => void }[] = []
  const build = vi.fn(() => new Promise<void>((resolve, reject) => executions.push({ resolve, reject })))
  const reportError = vi.fn()
  const queue = createRebuildQueue(build, reportError)
  return { executions, build, reportError, queue }
}

it("serializes builds and waits for the last edit without a redundant follow-up", async () => {
  const { executions, build, queue } = controlledBuilds()
  queue.schedule()
  await vi.advanceTimersByTimeAsync(200)
  queue.schedule()
  await vi.advanceTimersByTimeAsync(200)
  expect(build).toHaveBeenCalledTimes(1)
  queue.schedule()
  executions[0]!.resolve()
  await vi.advanceTimersByTimeAsync(199)
  expect(build).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(build).toHaveBeenCalledTimes(2)
  executions[1]!.resolve()
  await vi.advanceTimersByTimeAsync(1000)
  expect(build).toHaveBeenCalledTimes(2)
  await queue.close()
})

it("retains queued changes when the active build fails", async () => {
  const { executions, build, reportError, queue } = controlledBuilds()
  queue.schedule()
  await vi.advanceTimersByTimeAsync(200)
  queue.schedule()
  await vi.advanceTimersByTimeAsync(200)
  const error = new Error("Build failed")
  executions[0]!.reject(error)
  await vi.advanceTimersByTimeAsync(0)
  expect(reportError).toHaveBeenCalledExactlyOnceWith(error)
  expect(build).toHaveBeenCalledTimes(2)
  executions[1]!.resolve()
  await queue.close()
})

it("stops scheduling on close and waits for the active preparation", async () => {
  const { executions, build, queue } = controlledBuilds()
  queue.schedule()
  await vi.advanceTimersByTimeAsync(200)
  queue.schedule()
  let closed = false
  const closing = queue.close().then(() => closed = true)
  queue.schedule()
  await vi.advanceTimersByTimeAsync(1000)
  expect(closed).toBe(false)
  expect(build).toHaveBeenCalledTimes(1)
  executions[0]!.resolve()
  await closing
  expect(closed).toBe(true)
})
