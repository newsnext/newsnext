import process from "node:process"
import { setTimeout as delay } from "node:timers/promises"

export async function waitForDevelopmentServer(url: string, signal: AbortSignal, timeout = 30_000): Promise<void> {
  signal.throwIfAborted()
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeout)])
  while (!deadline.aborted) {
    try {
      const response = await fetch(new URL("/__newsnext_dev", url), { redirect: "error", signal: AbortSignal.any([deadline, AbortSignal.timeout(1000)]) })
      if (response.ok && (await response.json() as { app?: string }).app === "newsnext-app") return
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
  throw new Error(`NewsNext Vite is unavailable at ${url}; run bun run dev:web`)
}

if (import.meta.main) {
  const lifetime = new AbortController()
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => lifetime.abort())
  await waitForDevelopmentServer("http://127.0.0.1:3012", lifetime.signal)
}
