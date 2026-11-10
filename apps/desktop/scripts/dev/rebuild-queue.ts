export function createRebuildQueue(build: () => Promise<void>, reportError: (error: unknown) => void, delay = 200) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending = false
  let running: Promise<void> | undefined
  let closed = false

  function rebuild(): void {
    if (closed || running || !pending) return
    pending = false
    running = Promise.resolve().then(() => build()).catch(reportError).finally(() => {
      running = undefined
      if (!timer) rebuild()
    })
  }

  return {
    schedule(): void {
      if (closed) return
      pending = true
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
      pending = false
      await running
    },
  }
}
