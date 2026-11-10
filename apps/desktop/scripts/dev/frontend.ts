import { setTimeout as delay } from "node:timers/promises"

export async function waitForDevelopmentServer(url: string, signal: AbortSignal, timeout = 30_000): Promise<void> {
  signal.throwIfAborted()
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeout)])
  while (!deadline.aborted) {
    try {
      const response = await fetch(url, { method: "HEAD", redirect: "error", signal: AbortSignal.any([deadline, AbortSignal.timeout(1000)]) })
      if (response.ok) return
    } catch {
      if (deadline.aborted) break
    }
    try {
      await delay(250, undefined, { signal: deadline })
    } catch {
      break
    }
  }
  signal.throwIfAborted()
  throw new Error(`Vite is unavailable at ${url}; run 'bun run dev:web' from the app checkout`)
}
