import { expect, it, vi } from "vitest"
import { runCardRead } from "./live-card-read-queue"

it("limits remote reads to six and skips canceled queued work", async () => {
  let active = 0
  let max = 0
  const gates: Array<() => void> = []
  const read = vi.fn(async () => {
    active++
    max = Math.max(max, active)
    await new Promise<void>(resolve => gates.push(resolve))
    active--
    return 1
  })
  const abort = new AbortController()
  const first = Array.from({ length: 6 }, () => runCardRead(new AbortController().signal, read))
  const canceled = runCardRead(abort.signal, read)
  const rejected = expect(canceled).rejects.toThrow("Canceled")
  const next = runCardRead(new AbortController().signal, read)
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(6))
  abort.abort(new Error("Canceled"))
  await rejected
  gates.shift()!()
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(7))
  gates.splice(0).forEach(resolve => resolve())
  expect(await Promise.all([...first, next])).toEqual(Array.from({ length: 7 }).fill(1))
  expect(max).toBe(6)
  expect(active).toBe(0)
})
