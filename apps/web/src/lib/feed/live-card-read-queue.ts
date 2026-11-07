// Snapshot hydration and refresh share the daemon's bounded query capacity.
const MAX_READS = 6
let active = 0
const pending: Array<() => void> = []
export function runCardRead<T>(signal: AbortSignal, read: () => Promise<T>): Promise<T> {
  signal.throwIfAborted()
  return new Promise<T>((resolve, reject) => {
    function cancel() {
      const index = pending.indexOf(start)
      if (index !== -1)
        pending.splice(index, 1)
      reject(signal.reason)
    }
    function start() {
      signal.removeEventListener("abort", cancel)
      if (signal.aborted) {
        reject(signal.reason)
        pending.shift()?.()
        return
      }
      active++
      void Promise.resolve().then(() => {
        signal.throwIfAborted()
        return read()
      }).then(resolve, reject).finally(() => {
        active--
        pending.shift()?.()
      })
    }
    if (active < MAX_READS) {
      start()
    } else {
      pending.push(start)
      signal.addEventListener("abort", cancel, { once: true })
    }
  })
}
