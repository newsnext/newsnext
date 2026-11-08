type InputChange = "full" | "runtime"

export function createRebuildQueue(build: (change: InputChange) => Promise<void>, reportError: (error: unknown) => void, delay = 200) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: InputChange | undefined
  let running: Promise<void> | undefined
  let closed = false

  function rebuild(): void {
    if (closed || running || !pending) return
    const change = pending
    pending = undefined
    running = Promise.resolve().then(() => build(change)).catch(reportError).finally(() => {
      running = undefined
      if (!timer) rebuild()
    })
  }

  return {
    schedule(change: InputChange): void {
      if (closed) return
      pending = pending === "full" || change === "full" ? "full" : "runtime"
      clearTimeout(timer)
      timer = setTimeout(() => {
        timer = undefined
        rebuild()
      }, delay)
    },
    async close(): Promise<void> {
      closed = true
      clearTimeout(timer)
      timer = undefined
      pending = undefined
      await running
    },
  }
}
